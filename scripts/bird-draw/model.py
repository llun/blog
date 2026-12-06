from __future__ import annotations

from pathlib import Path
import numpy as np
from PIL import Image
import torch
from diffusers import AutoencoderKL, DPMSolverMultistepScheduler, UNet2DConditionModel
from peft import LoraConfig, get_peft_model, get_peft_model_state_dict, set_peft_model_state_dict
from safetensors.torch import load_file, save_file

SDXL_BASE_ID = "stabilityai/stable-diffusion-xl-base-1.0"
SDXL_VAE_ID = "madebyollin/sdxl-vae-fp16-fix"

STYLE_PROMPT = (
    "pr90birdsketch, hand-drawn ornithological pencil illustration on pure white paper, "
    "crisp dark graphite contour lines outlining beak, eye ring, feathers, legs, claws, and perch, "
    "bird shaded with fine individual coloured-pencil feather strokes, "
    "perch and foreground sketched in clean graphite linework and loose diagonal hatching fading into white paper"
)
NEGATIVE_PROMPT = (
    "photograph, photorealistic, grainy, stipple noise, film grain, blurry, smooth airbrush shading, "
    "bokeh background, coloured background, solid dark background, frame, border, text, watermark"
)

LORA_RANK = 10
LORA_ALPHA = 20
UNET_LORA_TARGETS = ["to_q", "to_k", "to_v", "to_out.0", "conv1", "conv2", "conv_shortcut"]


def load_pretrained_cached(cls, repo_id: str, **kwargs):
    try:
        return cls.from_pretrained(repo_id, local_files_only=True, **kwargs)
    except OSError:
        return cls.from_pretrained(repo_id, **kwargs)


def expand_unet_conv_in_to_8ch(unet: UNet2DConditionModel) -> None:
    """Expand UNet conv_in from 4 -> 8 channels ([z_noisy_drawing, z_clean_photo])."""
    if unet.conv_in.in_channels == 8:
        return
    old = unet.conv_in
    new_conv = torch.nn.Conv2d(
        8,
        old.out_channels,
        kernel_size=old.kernel_size,
        stride=old.stride,
        padding=old.padding,
        dtype=old.weight.dtype,
        device=old.weight.device,
    )
    with torch.no_grad():
        # Marigold-style warm-start: reuse pretrained VAE latent stem on z_photo ([:, 4:8])
        # so photo pose, thin legs, and feather contours enter the UNet at full scale from step 1.
        new_conv.weight[:, :4, :, :].copy_(old.weight)
        new_conv.weight[:, 4:8, :, :].copy_(old.weight * 0.65)
        new_conv.bias.copy_(old.bias)
    unet.conv_in = new_conv
    unet.register_to_config(in_channels=8)


@torch.no_grad()
def encode_sdxl_prompts(device: str) -> dict[str, torch.Tensor]:
    """Precompute positive and negative SDXL dual-CLIP embeddings once, then free 1.7 GB."""
    from transformers import AutoTokenizer, CLIPTextModel, CLIPTextModelWithProjection

    tok1 = load_pretrained_cached(AutoTokenizer, SDXL_BASE_ID, subfolder="tokenizer", use_fast=False)
    tok2 = load_pretrained_cached(AutoTokenizer, SDXL_BASE_ID, subfolder="tokenizer_2", use_fast=False)
    te1 = load_pretrained_cached(
        CLIPTextModel, SDXL_BASE_ID, subfolder="text_encoder", variant="fp16", torch_dtype=torch.float16
    ).to(device)
    te2 = load_pretrained_cached(
        CLIPTextModelWithProjection, SDXL_BASE_ID, subfolder="text_encoder_2", variant="fp16", torch_dtype=torch.float16
    ).to(device)
    te1.eval()
    te2.eval()

    def _encode_one(text: str) -> tuple[torch.Tensor, torch.Tensor]:
        ids1 = tok1(
            [text], padding="max_length", max_length=tok1.model_max_length, truncation=True, return_tensors="pt"
        ).input_ids.to(device)
        ids2 = tok2(
            [text], padding="max_length", max_length=tok2.model_max_length, truncation=True, return_tensors="pt"
        ).input_ids.to(device)
        out1 = te1(ids1, output_hidden_states=True)
        out2 = te2(ids2, output_hidden_states=True)
        hidden = torch.cat([out1.hidden_states[-2], out2.hidden_states[-2]], dim=-1)
        pooled = out2[0]
        return hidden.detach().cpu().to(torch.float16), pooled.detach().cpu().to(torch.float16)

    pos_emb, pos_pool = _encode_one(STYLE_PROMPT)
    neg_emb, neg_pool = _encode_one(NEGATIVE_PROMPT)

    del te1, te2
    if device == "mps":
        torch.mps.empty_cache()
    elif device == "cuda":
        torch.cuda.empty_cache()

    return {
        "prompt_embeds": pos_emb,
        "pooled_prompt_embeds": pos_pool,
        "negative_prompt_embeds": neg_emb,
        "negative_pooled_prompt_embeds": neg_pool,
    }


def build_trainable_sdxl_unet(device: str, compute_dtype: torch.dtype = torch.bfloat16):
    unet = load_pretrained_cached(
        UNet2DConditionModel,
        SDXL_BASE_ID,
        subfolder="unet",
        variant="fp16",
        torch_dtype=compute_dtype,
    )
    expand_unet_conv_in_to_8ch(unet)
    unet.requires_grad_(False)
    unet.enable_gradient_checkpointing()

    lora_cfg = LoraConfig(
        r=LORA_RANK,
        lora_alpha=LORA_ALPHA,
        target_modules=UNET_LORA_TARGETS,
        init_lora_weights="gaussian",
    )
    peft_unet = get_peft_model(unet, lora_cfg)
    peft_unet.to(device=device, dtype=compute_dtype)

    # Unfreeze 8-ch conv_in (46 KB) and conv_out (23 KB) so full-res 96x96 line nib & photo stem train directly.
    base = peft_unet.base_model.model
    base.conv_in.requires_grad_(True)
    base.conv_out.requires_grad_(True)

    for p in peft_unet.parameters():
        if p.requires_grad:
            p.data = p.data.float()
    return peft_unet


def save_sdxl_lora_bundle(peft_unet, prompt_bundle: dict[str, torch.Tensor], out_path: Path) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    base = peft_unet.base_model.model
    tensors: dict[str, torch.Tensor] = {
        "meta.lora_rank": torch.tensor([LORA_RANK], dtype=torch.int32),
        "meta.lora_alpha": torch.tensor([LORA_ALPHA], dtype=torch.int32),
        "conv_in.weight": base.conv_in.weight.detach().cpu().to(torch.float16),
        "conv_in.bias": base.conv_in.bias.detach().cpu().to(torch.float16),
        "conv_out.weight": base.conv_out.weight.detach().cpu().to(torch.float16),
        "conv_out.bias": base.conv_out.bias.detach().cpu().to(torch.float16),
    }
    for k, v in get_peft_model_state_dict(peft_unet).items():
        tensors[f"unet_lora.{k}"] = v.detach().cpu().to(torch.float16)
    for k, v in prompt_bundle.items():
        tensors[f"prompt.{k}"] = v.detach().cpu().to(torch.float16)
    save_file(tensors, str(out_path))
    out_path.chmod(0o644)


class BirdSketchSDXLEngine:
    """Paired 8-channel SDXL engine ([z_t, z_photo] -> PR #90 pencil drawing from pure noise)."""

    def __init__(self, weights_path: Path, device: str = "mps", lora_scale: float = 1.0):
        self.device = device
        self.dtype = torch.float16 if device in ("mps", "cuda") else torch.float32

        raw = load_file(str(weights_path), device="cpu")
        rank = int(raw["meta.lora_rank"].item()) if "meta.lora_rank" in raw else LORA_RANK
        base_alpha = float(raw["meta.lora_alpha"].item()) if "meta.lora_alpha" in raw else float(LORA_ALPHA)
        lora_sd = {k[len("unet_lora.") :]: v.to(self.dtype) for k, v in raw.items() if k.startswith("unet_lora.")}

        self.prompt_embeds = raw["prompt.prompt_embeds"].to(device=device, dtype=self.dtype)
        self.pooled_prompt_embeds = raw["prompt.pooled_prompt_embeds"].to(device=device, dtype=self.dtype)
        self.negative_prompt_embeds = raw["prompt.negative_prompt_embeds"].to(device=device, dtype=self.dtype)
        self.negative_pooled_prompt_embeds = raw["prompt.negative_pooled_prompt_embeds"].to(
            device=device, dtype=self.dtype
        )

        self.vae = load_pretrained_cached(AutoencoderKL, SDXL_VAE_ID, torch_dtype=self.dtype).to(device).eval()

        base_unet = load_pretrained_cached(
            UNet2DConditionModel, SDXL_BASE_ID, subfolder="unet", variant="fp16", torch_dtype=self.dtype
        )
        expand_unet_conv_in_to_8ch(base_unet)
        with torch.no_grad():
            base_unet.conv_in.weight.copy_(raw["conv_in.weight"].to(self.dtype))
            base_unet.conv_in.bias.copy_(raw["conv_in.bias"].to(self.dtype))
            if "conv_out.weight" in raw:
                base_unet.conv_out.weight.copy_(raw["conv_out.weight"].to(self.dtype))
                base_unet.conv_out.bias.copy_(raw["conv_out.bias"].to(self.dtype))

        lora_cfg = LoraConfig(r=rank, lora_alpha=base_alpha * lora_scale, target_modules=UNET_LORA_TARGETS)
        peft_unet = get_peft_model(base_unet, lora_cfg)
        set_peft_model_state_dict(peft_unet, lora_sd)
        self.unet = peft_unet.merge_and_unload().to(device=device, dtype=self.dtype).eval()

        sched_base = load_pretrained_cached(DPMSolverMultistepScheduler, SDXL_BASE_ID, subfolder="scheduler")
        self.scheduler = DPMSolverMultistepScheduler.from_config(
            sched_base.config,
            algorithm_type="dpmsolver++",
            use_karras_sigmas=False,
        )

    @torch.no_grad()
    def generate(
        self,
        photo_image: Image.Image,
        plate_image: Image.Image | None = None,
        strength: float = 0.66,
        image_guidance_scale: float = 2.0,
        text_guidance_scale: float = 6.0,
        guidance_rescale: float = 0.35,
        steps: int = 28,
        seed: int = 0,
    ) -> Image.Image:
        w, h = photo_image.size
        arr_photo = np.array(photo_image.convert("RGB"), dtype=np.float32) / 127.5 - 1.0
        t_photo = torch.from_numpy(arr_photo).permute(2, 0, 1).unsqueeze(0).to(device=self.device, dtype=self.dtype)
        z_photo = self.vae.encode(t_photo).latent_dist.mode() * self.vae.config.scaling_factor

        if plate_image is not None:
            arr_plate = np.array(plate_image.convert("RGB"), dtype=np.float32) / 127.5 - 1.0
            t_plate = torch.from_numpy(arr_plate).permute(2, 0, 1).unsqueeze(0).to(device=self.device, dtype=self.dtype)
            z_plate = self.vae.encode(t_plate).latent_dist.mode() * self.vae.config.scaling_factor
            # Blend true photo latent (full beak/head/leg contrast) with clean white-paper plate (bokeh cleared)
            z_cond = 0.55 * z_photo + 0.45 * z_plate
        else:
            z_plate = None
            z_cond = z_photo

        zeros_cond = torch.zeros_like(z_cond)
        cond_photo_cat = torch.cat([zeros_cond, z_cond, z_cond], dim=0)

        self.scheduler.set_timesteps(steps, device=self.device)
        gen = torch.Generator(device="cpu").manual_seed(seed)
        if z_plate is not None and strength < 0.999:
            init_step = max(1, min(int(round(steps * strength)), steps))
            timesteps = self.scheduler.timesteps[max(0, steps - init_step) :]
            noise = torch.randn(z_plate.shape, generator=gen, dtype=torch.float32).to(
                device=self.device, dtype=self.dtype
            )
            latents = self.scheduler.add_noise(z_plate, noise, timesteps[:1])
        else:
            timesteps = self.scheduler.timesteps
            latents = (
                torch.randn((1, 4, h // 8, w // 8), generator=gen, dtype=torch.float32).to(
                    device=self.device, dtype=self.dtype
                )
                * self.scheduler.init_noise_sigma
            )

        emb_cat = torch.cat([self.negative_prompt_embeds, self.negative_prompt_embeds, self.prompt_embeds], dim=0)
        pool_cat = torch.cat(
            [self.negative_pooled_prompt_embeds, self.negative_pooled_prompt_embeds, self.pooled_prompt_embeds], dim=0
        )
        time_ids = torch.tensor([[h, w, 0, 0, h, w]], device=self.device, dtype=self.dtype).repeat(3, 1)

        for t in timesteps:
            scaled_z = self.scheduler.scale_model_input(latents, t)
            z_cat = torch.cat([scaled_z, scaled_z, scaled_z], dim=0)
            model_in = torch.cat([z_cat, cond_photo_cat], dim=1)
            pred = self.unet(
                model_in,
                t,
                encoder_hidden_states=emb_cat,
                added_cond_kwargs={"text_embeds": pool_cat, "time_ids": time_ids},
                return_dict=False,
            )[0]
            pred_uncond, pred_img, pred_both = pred.chunk(3)
            guided = (
                pred_uncond
                + image_guidance_scale * (pred_img - pred_uncond)
                + text_guidance_scale * (pred_both - pred_img)
            )
            if guidance_rescale > 0.0:
                std_pos = pred_both.std(dim=(1, 2, 3), keepdim=True)
                std_cfg = guided.std(dim=(1, 2, 3), keepdim=True).clamp(min=1e-6)
                rescaled = guided * (std_pos / std_cfg)
                guided = guidance_rescale * rescaled + (1.0 - guidance_rescale) * guided

            latents = self.scheduler.step(guided, t, latents, return_dict=False)[0]

        decoded = self.vae.decode(latents / self.vae.config.scaling_factor, return_dict=False)[0]
        rgb_out = (decoded[0].float().clamp(-1.0, 1.0) * 0.5 + 0.5).mul(255.0).round().byte()
        return Image.fromarray(rgb_out.permute(1, 2, 0).cpu().numpy(), mode="RGB")
