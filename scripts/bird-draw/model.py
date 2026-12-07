from __future__ import annotations

import json
import math
from pathlib import Path

import torch
import torch.nn.functional as F
from accelerate import init_empty_weights
from huggingface_hub import hf_hub_download
from PIL import Image
from safetensors.torch import load_file
from torchvision.transforms.functional import to_tensor

import flux3.transformer as flux3_transformer
from flux3.checkpoints import (
    BASE_REPO,
    CONFIG_FILE,
    DIT_FILE,
    QWEN_COMFY_FILE,
    QWEN_COMFY_REPO,
    VAE_FILE,
)
from flux3.image_vae import Flux3ImageVAE
from flux3.pipeline import Flux3Pipeline
from flux3.qwen3_vl import load_qwen3vl_text_encoder
from flux3.text_encoder import encode_flux3_prompt
from flux3.transformer import Flux3Transformer, Flux3TransformerParams

LORA_ALPHA = 32  # bird_flux3.yaml: linear 64, linear_alpha 32
LORA_RANK = 64
PROMPT = (
    "pencil drawing of the {species}, bird in colour, "
    "surroundings in soft graphite on white paper"
)


def merge_lora(module: torch.nn.Module, state_dict: dict, scale: float) -> int:
    """Merge ai-toolkit LoRA pairs into ``module`` in place: W += scale * B @ A.

    Keys are module-relative (``<name>.lora_A.weight``) and may carry the
    ``diffusion_model.`` prefix ai-toolkit saves. Returns the merged count.
    """
    modules = dict(module.named_modules())
    merged = 0
    for key in state_dict:
        if not key.endswith("lora_A.weight"):
            continue
        name = key[: -len("lora_A.weight")].rstrip(".")
        if name.startswith("diffusion_model."):
            name = name[len("diffusion_model.") :]
        a = state_dict[key].float()
        b = state_dict[key.replace("lora_A", "lora_B")].float()
        weight = modules[name].weight
        weight.data += ((b @ a) * scale).to(weight.device, weight.dtype)
        merged += 1
    return merged


def _transformer_params(config: dict) -> Flux3TransformerParams:
    d = config["dit"]
    in_channels = {m: c for m, c in d["in_channels"].items() if m != "text"}
    return Flux3TransformerParams(
        in_channels=in_channels,
        sequence={f"x_{m}": m for m in in_channels},
        vec_in_dim=d.get("vec_in_dim"),
        context_in_dim=d["in_channels"]["text"],
        hidden_size=d["hidden"],
        num_heads=d["heads"],
        depth=d["depth"],
        depth_single_blocks=d["depth_single"],
        axes_dim=list(d["axes_dim"]),
        theta=d["theta"],
        mlp_ratio=d["mlp_ratio"],
        out_modes=list(d["out_modes"]),
    )


class BirdFlux3Engine:
    """FLUX.3 klein base + bird LoRA, i2i from a reference photo."""

    def __init__(self, lora_path: Path, device: str = "mps"):
        self.device = device
        self.device_torch = torch.device(device)
        self.torch_dtype = torch.bfloat16
        if device == "mps":
            flux3_transformer.rope = flux3_transformer.rope_on_cpu

        config = json.loads(Path(hf_hub_download(BASE_REPO, CONFIG_FILE)).read_text())
        self.transformer = self._load(
            lambda: Flux3Transformer(_transformer_params(config)),
            hf_hub_download(BASE_REPO, DIT_FILE),
        )
        self.vae = self._load(Flux3ImageVAE, hf_hub_download(BASE_REPO, VAE_FILE))
        self.text_encoder, self.processor = load_qwen3vl_text_encoder(
            hf_hub_download(QWEN_COMFY_REPO, QWEN_COMFY_FILE), dtype=self.torch_dtype
        )
        self.text_encoder.to(self.device_torch)

        if merge_lora(self.transformer, load_file(str(lora_path)), LORA_ALPHA / LORA_RANK) == 0:
            raise ValueError(f"{lora_path} has no lora_A/lora_B pairs for this transformer")
        self.pipeline = Flux3Pipeline(self)

    def _load(self, build, weights_path: str) -> torch.nn.Module:
        # build on meta, then assign the file's tensors: one copy of the weights
        with init_empty_weights(include_buffers=False):
            module = build()
        module.load_state_dict(load_file(weights_path), assign=True)
        return (
            module.to(self.device_torch, dtype=self.torch_dtype)
            .eval()
            .requires_grad_(False)
        )

    @torch.no_grad()
    def encode_images(self, image_list: list[torch.Tensor]) -> torch.Tensor:
        """(C, H, W) pixels in [-1, 1] -> (B, 128, H/16, W/16) latents."""
        batch = torch.stack(
            [img.to(self.device_torch, dtype=self.vae.dtype) for img in image_list]
        )
        return self.vae.encode(batch).to(self.device_torch, dtype=self.torch_dtype)

    @torch.no_grad()
    def decode_latents(self, latents: torch.Tensor) -> torch.Tensor:
        return self.vae.decode(latents.to(self.device_torch, self.vae.dtype)).to(
            self.device_torch, dtype=self.torch_dtype
        )

    def _fit_reference(self, img: torch.Tensor, target_pixels: int) -> torch.Tensor:
        """Area-match a (1, C, H, W) reference to the target, snapped to 16 px."""
        sc = 16
        h, w = img.shape[-2], img.shape[-1]
        ratio = h / w
        new_h = math.sqrt(target_pixels * ratio)
        new_w = new_h / ratio
        new_h = max(sc, int(round(new_h / sc)) * sc)
        new_w = max(sc, int(round(new_w / sc)) * sc)
        if (new_h, new_w) != (h, w):
            img = F.interpolate(img.float(), size=(new_h, new_w), mode="bilinear")
        return img

    @torch.no_grad()
    def generate(
        self,
        photo: Image.Image,
        species: str,
        width: int = 1024,
        height: int = 1024,
        steps: int = 28,
        guidance: float = 3.5,
        seed: int = 42,
        strength: float = 1.0,
        init: Image.Image | None = None,  # img2img start image (default: the photo)
        init_mask=None,  # (H, W) array: where the start image is used; elsewhere plain noise
    ) -> Image.Image:
        width = width // 16 * 16
        height = height // 16 * 16
        prompt = PROMPT.format(species=species)
        # cond and uncond share one padded window, as the DiT was trained
        ctx = encode_flux3_prompt(
            self.text_encoder, self.processor, [prompt, ""], dtype=self.torch_dtype
        )
        ref = self._fit_reference(
            to_tensor(photo.convert("RGB")).unsqueeze(0), width * height
        )
        return self.pipeline(
            cond_embeds=ctx[0],
            uncond_embeds=ctx[1],
            height=height,
            width=width,
            num_inference_steps=steps,
            guidance_scale=guidance,
            generator=torch.Generator(device="cpu").manual_seed(seed),
            ctrl_imgs=[ref],
            init_image=to_tensor((init or photo).convert("RGB").resize((width, height), Image.LANCZOS)).unsqueeze(0),
            strength=strength,
            init_mask=None if init_mask is None else torch.as_tensor(init_mask),
        )[0]
