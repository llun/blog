from __future__ import annotations

import argparse
import json
import math
import random
import time
from pathlib import Path
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageEnhance, ImageFont
import torch
import torch.nn.functional as F
from diffusers import AutoencoderKL, DDPMScheduler

from dataset import HELDOUT_SPECIES, STYLE_ANCHOR_SPECIES, build_dataset
from draw import DEFAULT_WEIGHTS, render_drawing_array
from masks import select_device
from model import (
    SDXL_BASE_ID,
    SDXL_VAE_ID,
    BirdSketchSDXLEngine,
    build_trainable_sdxl_unet,
    encode_sdxl_prompts,
    load_pretrained_cached,
    save_sdxl_lora_bundle,
)

TINY_SKY_SILHOUETTES = {
    "BirdOsprey",
    "BirdGreyHeron",
    "BirdHenHarrier",
    "BirdShortToedSnakeEagle",
    "BirdEurasianJay",
    "BirdRedKite",
}

TRAIN_RES = 768
LATENT_RES = TRAIN_RES // 8


def _bird_and_leg_box(mask_arr: np.ndarray, w: int, h: int) -> tuple[int, int, int, int] | None:
    """Return square crop box around bird + lower leg/perch corridor so feather & leg lines fill 768x768."""
    ys, xs = np.where(mask_arr >= 0.5)
    if len(xs) < 64:
        return None
    bx0, bx1 = int(xs.min()), int(xs.max())
    by0, by1 = int(ys.min()), int(ys.max())
    bw, bh = bx1 - bx0, by1 - by0
    ey0 = max(0, by0 - int(0.08 * bh))
    ey1 = min(h, by1 + int(0.35 * bh))
    side = int(round(max(bw * 1.20, (ey1 - ey0) * 1.08)))
    side = max(224, min(min(w, h), side))
    if side >= int(0.92 * min(w, h)):
        return None
    cx = (bx0 + bx1) // 2
    cy = (ey0 + ey1) // 2
    x0 = max(0, min(w - side, cx - side // 2))
    y0 = max(0, min(h - side, cy - side // 2))
    return (x0, y0, x0 + side, y0 + side)


def _rotate_pair(photo_im: Image.Image, target_im: Image.Image, angle_deg: float) -> tuple[Image.Image, Image.Image]:
    p_arr = np.array(photo_im, dtype=np.uint8)
    t_arr = np.array(target_im, dtype=np.uint8)
    h, w = p_arr.shape[:2]
    mat = cv2.getRotationMatrix2D((w / 2.0, h / 2.0), angle_deg, 1.0)
    p_rot = cv2.warpAffine(p_arr, mat, (w, h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REFLECT_101)
    t_rot = cv2.warpAffine(
        t_arr, mat, (w, h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_CONSTANT, borderValue=(255, 255, 255)
    )
    return Image.fromarray(p_rot), Image.fromarray(t_rot)


def _compute_line_weight_map(target_im: Image.Image) -> torch.Tensor:
    """
    Spatial loss weight map (1, LATENT_RES, LATENT_RES):
    - 1.0x on blank #FFFFFF paper
    - up to 5.2x on crisp dark graphite contour lines (Sobel edges), bird legs, and coloured-pencil strokes.
    """
    arr_u8 = np.array(target_im, dtype=np.uint8)
    arr = arr_u8.astype(np.float32)
    gray = cv2.cvtColor(arr_u8, cv2.COLOR_RGB2GRAY).astype(np.float32)
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    edge_mag = np.clip(np.hypot(gx, gy) / 140.0, 0.0, 1.0)
    ink = np.clip((248.0 - arr.min(axis=2)) / 65.0, 0.0, 1.0)
    chroma = np.clip((arr.max(axis=2) - arr.min(axis=2)) / 25.0, 0.0, 1.0)

    # Capped near 2x: heavier line weights made invented strokes on blank paper cheap.
    raw_weight = 1.0 + 0.5 * np.maximum(ink, chroma) + 0.6 * edge_mag
    # Max-pool each 8x8 pixel block into its 96x96 latent cell so 1-3 px pencil lines & legs keep their weight
    stride = TRAIN_RES // LATENT_RES
    small = raw_weight.reshape(LATENT_RES, stride, LATENT_RES, stride).max(axis=(1, 3))
    small = small / max(0.25, float(small.mean()))
    return torch.from_numpy(small).unsqueeze(0).to(torch.float16)


@torch.no_grad()
def precompute_paired_latents(
    dataset_dir: Path,
    train_items: list[dict],
    device: str,
) -> list[dict[str, object]]:
    """Pre-encode co-registered (z_photo, z_target, line_weight) views at 768x768."""
    latent_cache_path = dataset_dir / f"sdxl_paired_8ch_latents_{TRAIN_RES}.pt"
    if latent_cache_path.exists():
        print(f"[train] loading cached paired 8-ch latents from {latent_cache_path}", flush=True)
        return torch.load(latent_cache_path, map_location="cpu", weights_only=False)

    dtype = torch.float16 if device in ("mps", "cuda") else torch.float32
    vae = load_pretrained_cached(AutoencoderKL, SDXL_VAE_ID, torch_dtype=dtype).to(device).eval()

    def _encode_pil(im: Image.Image) -> torch.Tensor:
        arr = np.array(im, dtype=np.float32) / 127.5 - 1.0
        t_in = torch.from_numpy(arr).permute(2, 0, 1).unsqueeze(0).to(device=device, dtype=dtype)
        return (vae.encode(t_in).latent_dist.mode() * vae.config.scaling_factor)[0].detach().cpu().to(torch.float16)

    records: list[dict[str, object]] = []
    rng = random.Random(42)

    for idx, entry in enumerate(train_items, start=1):
        photo_im = Image.open(dataset_dir / entry["photo"]).convert("RGB")
        target_im = Image.open(dataset_dir / entry["target"]).convert("RGB")
        mask_arr = np.array(Image.open(dataset_dir / entry["mask"]).convert("L"), dtype=np.float32) / 255.0
        w, h = target_im.size
        aligned = bool(entry.get("aligned_pair", True))
        is_exemplar = int(entry.get("weight", 1)) > 1

        paired_views: list[tuple[Image.Image | None, Image.Image]] = []

        if not entry["is_card"]:
            p_sq = photo_im.resize((TRAIN_RES, TRAIN_RES), Image.Resampling.LANCZOS) if aligned else None
            t_sq = target_im.resize((TRAIN_RES, TRAIN_RES), Image.Resampling.LANCZOS)
            paired_views.append((p_sq, t_sq))
            if aligned and is_exemplar and p_sq is not None:
                paired_views.append(_rotate_pair(p_sq, t_sq, 6.0))
                paired_views.append(_rotate_pair(p_sq, t_sq, -6.0))
        else:
            side = h
            ys, xs = np.where(mask_arr >= 0.5)
            cx = int(np.mean(xs)) if len(xs) > 0 else w // 2
            x_bird = max(0, min(w - side, cx - side // 2))
            box_main = (x_bird, 0, x_bird + side, side)
            p_sq = photo_im.crop(box_main).resize((TRAIN_RES, TRAIN_RES), Image.Resampling.LANCZOS) if aligned else None
            t_sq = target_im.crop(box_main).resize((TRAIN_RES, TRAIN_RES), Image.Resampling.LANCZOS)
            paired_views.append((p_sq, t_sq))
            if aligned and is_exemplar and p_sq is not None:
                paired_views.append(_rotate_pair(p_sq, t_sq, 5.5))
            if aligned:
                for x_alt in (0, w - side):
                    if abs(x_alt - x_bird) >= 96:
                        box_alt = (x_alt, 0, x_alt + side, side)
                        paired_views.append(
                            (
                                photo_im.crop(box_alt).resize((TRAIN_RES, TRAIN_RES), Image.Resampling.LANCZOS),
                                target_im.crop(box_alt).resize((TRAIN_RES, TRAIN_RES), Image.Resampling.LANCZOS),
                            )
                        )

        if aligned:
            cbox = _bird_and_leg_box(mask_arr, w, h)
            if cbox is not None:
                paired_views.append(
                    (
                        photo_im.crop(cbox).resize((TRAIN_RES, TRAIN_RES), Image.Resampling.LANCZOS),
                        target_im.crop(cbox).resize((TRAIN_RES, TRAIN_RES), Image.Resampling.LANCZOS),
                    )
                )

        zero_lat = torch.zeros((4, LATENT_RES, LATENT_RES), dtype=torch.float16)
        for p_crop, t_crop in paired_views:
            for flipped in (False, True):
                t_use = t_crop.transpose(Image.Transpose.FLIP_LEFT_RIGHT) if flipped else t_crop
                z_tgt = _encode_pil(t_use)
                if p_crop is not None:
                    p_use = p_crop.transpose(Image.Transpose.FLIP_LEFT_RIGHT) if flipped else p_crop
                    if flipped:
                        # Mild camera exposure jitter on photo only -> drawing stays pure white paper
                        p_use = ImageEnhance.Brightness(p_use).enhance(rng.uniform(0.93, 1.07))
                        p_use = ImageEnhance.Contrast(p_use).enhance(rng.uniform(0.93, 1.07))
                    z_ph = _encode_pil(p_use)
                    has_photo = True
                else:
                    z_ph = zero_lat
                    has_photo = False

                records.append(
                    {
                        "z_target": z_tgt,
                        "z_photo": z_ph,
                        "has_photo": has_photo,
                        "line_weight": _compute_line_weight_map(t_use),
                        "weight": int(entry.get("weight", 1)),
                        "species": entry["species"],
                    }
                )

        if idx % 25 == 0 or idx == len(train_items):
            print(f"[train] encoded {idx}/{len(train_items)} pairs -> {len(records)} paired views", flush=True)

    del vae
    if device == "mps":
        torch.mps.empty_cache()
    elif device == "cuda":
        torch.cuda.empty_cache()

    torch.save(records, latent_cache_path)
    return records


def render_comparison_sheet(
    engine: BirdSketchSDXLEngine,
    dataset_dir: Path,
    manifest: dict,
    species_list: list[str],
    out_path: Path,
    image_guidance_scale: float = 1.8,
    text_guidance_scale: float = 6.0,
) -> list[dict]:
    """Render side-by-side contact sheet: Source Photo | PR #90 Grok 4.7 | Local Paired SDXL."""
    covers = {x["species"]: x for x in manifest["kept"] if not x["is_card"]}
    rows: list[Image.Image] = []
    report: list[dict] = []
    tile = 384
    header_h = 34
    font = ImageFont.load_default()

    for species in species_list:
        entry = covers[species]
        photo = np.array(Image.open(dataset_dir / entry["photo"]).convert("RGB"), dtype=np.uint8)
        grok = np.array(Image.open(dataset_dir / entry["target"]).convert("RGB"), dtype=np.uint8)
        mask_arr = np.array(Image.open(dataset_dir / entry["mask"]).convert("L"), dtype=np.float32) / 255.0

        local_rgb, out_mask, metrics = render_drawing_array(
            engine,
            photo,
            bird_mask=mask_arr,
            target_w=512,
            target_h=512,
            crop_mode=False,
            image_guidance_scale=image_guidance_scale,
            text_guidance_scale=text_guidance_scale,
        )
        print(
            f"[eval] {species:28s} bg_drift={metrics['max_bg_color_drift']:.1f} "
            f"paper={metrics['corner_paper_mean']:.1f}",
            flush=True,
        )

        non_white = (local_rgb.min(axis=2) < 248).astype(np.float32)
        bird_ink_recall = float((non_white * (out_mask >= 0.5)).sum() / max(1.0, (out_mask >= 0.5).sum()))
        l1_vs_grok = float(np.abs(local_rgb.astype(np.float32) - grok.astype(np.float32)).mean())

        report.append(
            {
                "species": species,
                "max_bg_color_drift": metrics["max_bg_color_drift"],
                "corner_paper_mean": round(metrics["corner_paper_mean"], 2),
                "bird_ink_coverage": round(bird_ink_recall, 3),
                "mae_vs_grok_255": round(l1_vs_grok, 2),
            }
        )

        row_im = Image.new("RGB", (tile * 3 + 16, tile + header_h + 8), (246, 246, 247))
        draw = ImageDraw.Draw(row_im)
        label = species.replace("Bird", "")
        draw.text((8, 10), f"{label} - Source Photo", fill=(23, 23, 26), font=font)
        draw.text((tile + 12, 10), f"{label} - PR #90 (Grok 4.7)", fill=(23, 23, 26), font=font)
        draw.text((tile * 2 + 16, 10), f"{label} - Local Paired SDXL", fill=(31, 85, 208), font=font)

        for col_idx, arr in enumerate((photo, grok, local_rgb)):
            im_tile = Image.fromarray(arr).resize((tile, tile), Image.Resampling.LANCZOS)
            row_im.paste(im_tile, (col_idx * (tile + 4) + 4, header_h))
        rows.append(row_im)

    total_h = sum(r.height for r in rows)
    sheet = Image.new("RGB", (rows[0].width, total_h), (246, 246, 247))
    y = 0
    for r in rows:
        sheet.paste(r, (0, y))
        y += r.height

    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out_path, format="JPEG", quality=92)
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description="Train paired 8-channel SDXL PR #90 pencil-line model.")
    parser.add_argument("--steps", type=int, default=1400, help="Optimizer steps (default: 1400)")
    parser.add_argument("--batch-size", type=int, default=0, help="Micro-batch size (0 = 4 on CUDA, 1 on MPS)")
    parser.add_argument("--grad-accum", type=int, default=1, help="Gradient accumulation steps (default: 1)")
    parser.add_argument("--lr", type=float, default=1.2e-4, help="Base LoRA learning rate (default: 1.2e-4)")
    parser.add_argument("--grad-loss-weight", type=float, default=0.32, help="Latent edge/anti-grain gradient loss weight")
    parser.add_argument("--snr-gamma", type=float, default=5.0, help="Min-SNR loss weighting gamma")
    parser.add_argument("--noise-offset", type=float, default=0.04, help="Noise offset for crisp #FFFFFF paper")
    parser.add_argument("--dataset-dir", type=Path, default=None, help="Optional pre-extracted dataset directory")
    parser.add_argument("--out", type=Path, default=DEFAULT_WEIGHTS, help="Output .safetensors path")
    parser.add_argument("--skip-eval", action="store_true", help="Skip rendering evaluation sheets after saving weights")
    args = parser.parse_args()

    random.seed(42)
    np.random.seed(42)
    torch.manual_seed(42)

    device = select_device()
    batch_size = args.batch_size if args.batch_size > 0 else (4 if device == "cuda" else 1)

    if args.dataset_dir is not None:
        dataset_dir = args.dataset_dir
        manifest = json.loads((dataset_dir / "manifest.json").read_text())
        cache_root = dataset_dir.parent
    else:
        repo_root = Path(__file__).resolve().parents[2]
        cache_root = repo_root / ".cache" / "bird-draw"
        dataset_dir = cache_root / "dataset"
        manifest = build_dataset(repo_root, dataset_dir, force=False)

    train_items = [
        x for x in manifest["kept"] if x["split"] == "train" and x["species"] not in TINY_SKY_SILHOUETTES
    ]
    aligned_n = sum(1 for x in train_items if x.get("aligned_pair", True))
    exemplar_n = sum(1 for x in train_items if x.get("weight", 1) > 1)
    print(
        f"[train] {len(train_items)} PR #90 drawings ({aligned_n} co-registered pairs, "
        f"{exemplar_n} Robin/Tit/Woodpecker/Redshank exemplars), "
        f"{manifest['val_count']} unseen held-out items",
        flush=True,
    )

    prompt_bundle = encode_sdxl_prompts(device)
    records = precompute_paired_latents(dataset_dir, train_items, device)

    weighted_pool: list[dict[str, object]] = []
    for rec in records:
        # Photo-less views taught the style prompt to invent birds; exemplars already get extra rotated views.
        if rec["has_photo"]:
            weighted_pool.append(rec)
    print(
        f"[train] paired pool: {len(records)} unique 768x768 views -> {len(weighted_pool)} weighted views "
        f"(batch_size={batch_size}, grad_accum={args.grad_accum})",
        flush=True,
    )

    compute_dtype = torch.bfloat16 if device in ("mps", "cuda") else torch.float32
    peft_unet = build_trainable_sdxl_unet(device=device, compute_dtype=compute_dtype)

    conv_in_params: list[torch.nn.Parameter] = []
    conv_out_params: list[torch.nn.Parameter] = []
    lora_params: list[torch.nn.Parameter] = []
    for name, p in peft_unet.named_parameters():
        if not p.requires_grad:
            continue
        if "conv_in." in name:
            conv_in_params.append(p)
        elif "conv_out." in name:
            conv_out_params.append(p)
        else:
            lora_params.append(p)
    trainable = conv_in_params + conv_out_params + lora_params
    param_count = sum(p.numel() for p in trainable)
    print(
        f"[train] Paired 8-ch SDXL ready on {device} ({compute_dtype}): "
        f"{param_count:,} params (~{param_count * 2 / (1024 * 1024):.1f} MB fp16)",
        flush=True,
    )

    noise_scheduler = load_pretrained_cached(DDPMScheduler, SDXL_BASE_ID, subfolder="scheduler")
    alphas_cumprod = noise_scheduler.alphas_cumprod.to(device=device, dtype=torch.float32)

    pos_emb = prompt_bundle["prompt_embeds"][0].to(device=device, dtype=compute_dtype)
    pos_pool = prompt_bundle["pooled_prompt_embeds"][0].to(device=device, dtype=compute_dtype)
    neg_emb = prompt_bundle["negative_prompt_embeds"][0].to(device=device, dtype=compute_dtype)
    neg_pool = prompt_bundle["negative_pooled_prompt_embeds"][0].to(device=device, dtype=compute_dtype)
    time_ids_one = torch.tensor([TRAIN_RES, TRAIN_RES, 0, 0, TRAIN_RES, TRAIN_RES], device=device, dtype=compute_dtype)

    optimizer = torch.optim.AdamW(
        [
            {"params": conv_in_params, "lr": args.lr * 12.0, "weight_decay": 1e-4},
            {"params": conv_out_params, "lr": args.lr * 2.0, "weight_decay": 1e-4},
            {"params": lora_params, "lr": args.lr, "weight_decay": 1e-4},
        ],
        betas=(0.9, 0.999),
    )
    warmup = min(60, max(1, args.steps // 12))

    def lr_lambda(s: int) -> float:
        if s < warmup:
            return float(s + 1) / float(warmup)
        prog = (s - warmup) / float(max(1, args.steps - warmup))
        return 0.08 + 0.92 * 0.5 * (1.0 + math.cos(math.pi * prog))

    lr_sched = torch.optim.lr_scheduler.LambdaLR(optimizer, lr_lambda)

    peft_unet.train()
    optimizer.zero_grad(set_to_none=True)
    step = 0
    micro = 0
    running_loss = 0.0
    t0 = time.time()

    autocast_ctx = (
        torch.autocast(device_type=device, dtype=compute_dtype)
        if device in ("mps", "cuda")
        else torch.autocast(device_type="cpu", enabled=False)
    )

    while step < args.steps:
        batch = [random.choice(weighted_pool) for _ in range(batch_size)]
        z_tgt = torch.stack([b["z_target"] for b in batch]).to(device=device, dtype=torch.float32)
        z_ph = torch.stack([b["z_photo"] for b in batch]).to(device=device, dtype=torch.float32)
        line_w = torch.stack([b["line_weight"] for b in batch]).to(device=device, dtype=torch.float32)

        emb_list = []
        pool_list = []
        for idx_b, b in enumerate(batch):
            if not b["has_photo"]:
                z_ph[idx_b].zero_()
                emb_list.append(pos_emb)
                pool_list.append(pos_pool)
            else:
                r = random.random()
                if r < 0.15:
                    # Drop both photo & style prompt -> enables image_guidance_scale
                    z_ph[idx_b].zero_()
                    emb_list.append(neg_emb)
                    pool_list.append(neg_pool)
                elif r < 0.30:
                    # Keep photo, drop style prompt -> enables text_guidance_scale
                    emb_list.append(neg_emb)
                    pool_list.append(neg_pool)
                else:
                    emb_list.append(pos_emb)
                    pool_list.append(pos_pool)

        emb = torch.stack(emb_list, dim=0)
        pool = torch.stack(pool_list, dim=0)
        time_ids = time_ids_one.unsqueeze(0).expand(batch_size, -1)

        t = torch.randint(0, noise_scheduler.config.num_train_timesteps, (batch_size,), device=device, dtype=torch.long)
        noise = torch.randn_like(z_tgt)
        if args.noise_offset > 0:
            noise = noise + args.noise_offset * torch.randn(
                (batch_size, z_tgt.shape[1], 1, 1), device=device, dtype=z_tgt.dtype
            )

        noisy_lat = noise_scheduler.add_noise(z_tgt, noise, t)
        if noise_scheduler.config.prediction_type == "epsilon":
            target = noise
        elif noise_scheduler.config.prediction_type == "v_prediction":
            target = noise_scheduler.get_velocity(z_tgt, noise, t)
        else:
            raise ValueError(f"Unsupported prediction_type: {noise_scheduler.config.prediction_type}")

        model_in = torch.cat([noisy_lat, z_ph], dim=1).to(compute_dtype)
        with autocast_ctx:
            pred = peft_unet(
                model_in,
                t,
                encoder_hidden_states=emb,
                added_cond_kwargs={"text_embeds": pool, "time_ids": time_ids},
                return_dict=False,
            )[0]

        pred_f = pred.float()
        sq_err = (pred_f - target.float()).pow(2) * line_w
        mse = sq_err.mean(dim=(1, 2, 3))
        alpha_t = alphas_cumprod[t]
        snr = alpha_t / (1.0 - alpha_t).clamp(min=1e-6)
        snr_weight = torch.minimum(snr, torch.full_like(snr, args.snr_gamma)) / snr.clamp(min=1e-6)
        diff_loss = (mse * snr_weight).mean()

        # Reconstruct z0_pred and enforce crisp latent line transitions + zero sandy grain between lines
        sqrt_alpha = alpha_t.sqrt().view(-1, 1, 1, 1).clamp(min=0.15)
        sqrt_one_minus = (1.0 - alpha_t).clamp(min=1e-6).sqrt().view(-1, 1, 1, 1)
        if noise_scheduler.config.prediction_type == "epsilon":
            z0_pred = ((noisy_lat - sqrt_one_minus * pred_f) / sqrt_alpha).clamp(-6.0, 6.0)
        else:
            z0_pred = (sqrt_alpha * noisy_lat - sqrt_one_minus * pred_f).clamp(-6.0, 6.0)

        dx_err = F.smooth_l1_loss(
            z0_pred[:, :, :, 1:] - z0_pred[:, :, :, :-1],
            z_tgt[:, :, :, 1:] - z_tgt[:, :, :, :-1],
            reduction="none",
            beta=0.05,
        ).mean(dim=(1, 2, 3))
        dy_err = F.smooth_l1_loss(
            z0_pred[:, :, 1:, :] - z0_pred[:, :, :-1, :],
            z_tgt[:, :, 1:, :] - z_tgt[:, :, :-1, :],
            reduction="none",
            beta=0.05,
        ).mean(dim=(1, 2, 3))
        grad_loss = (alpha_t.pow(2) * (dx_err + dy_err)).mean()

        loss = diff_loss + args.grad_loss_weight * grad_loss

        (loss / args.grad_accum).backward()
        running_loss += float(loss.item()) / args.grad_accum
        micro += 1

        if micro % args.grad_accum != 0:
            continue

        torch.nn.utils.clip_grad_norm_(trainable, 1.0)
        optimizer.step()
        lr_sched.step()
        optimizer.zero_grad(set_to_none=True)
        step += 1

        if step % 50 == 0 or step == 1 or step == args.steps:
            avg = running_loss / (1 if step == 1 else min(50, step))
            if step > 1:
                running_loss = 0.0
            elapsed = time.time() - t0
            sec_per_step = elapsed / step
            eta = sec_per_step * (args.steps - step)
            print(
                f"[train] step {step:4d}/{args.steps} | loss={avg:.4f} | {sec_per_step:.2f}s/step | ETA {eta / 60:.1f}m",
                flush=True,
            )

    save_sdxl_lora_bundle(peft_unet, prompt_bundle, args.out)
    size_mb = args.out.stat().st_size / (1024 * 1024)
    print(f"[train] saved Paired 8-ch SDXL bundle to {args.out} ({size_mb:.2f} MB)", flush=True)

    del peft_unet, optimizer
    if device == "mps":
        torch.mps.empty_cache()
    elif device == "cuda":
        torch.cuda.empty_cache()

    if args.skip_eval:
        return

    engine = BirdSketchSDXLEngine(args.out, device=device)

    heldout_sheet = cache_root / "heldout-comparison.jpg"
    report = render_comparison_sheet(engine, dataset_dir, manifest, HELDOUT_SPECIES, heldout_sheet)
    (cache_root / "heldout-metrics.json").write_text(json.dumps(report, indent=2) + "\n")
    print(f"[train] rendered 5-species unseen comparison sheet -> {heldout_sheet}", flush=True)

    anchor_sheet = cache_root / "style-anchors-comparison.jpg"
    render_comparison_sheet(engine, dataset_dir, manifest, STYLE_ANCHOR_SPECIES, anchor_sheet)
    print(f"[train] rendered 4-species Robin/Tit/Woodpecker/Redshank anchor sheet -> {anchor_sheet}", flush=True)


if __name__ == "__main__":
    main()
