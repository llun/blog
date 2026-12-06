from __future__ import annotations

import argparse
import subprocess
from pathlib import Path
import cv2
import numpy as np
from PIL import Image

from masks import (
    build_clean_white_plate,
    compute_bird_crop,
    enforce_neutral_outside_bird,
    level_white_paper,
    load_rgb_and_icc,
    lock_bird_plumage_chrominance,
    save_jpeg_with_icc,
    segment_bird,
    select_device,
    verify_output_consistency,
)
from model import BirdSketchSDXLEngine

WATER_KEEP = 1.0  # water photos keep their whole drawn surface
DEFAULT_WEIGHTS = Path(__file__).resolve().parent / "weights" / "bird-sketch-lora.safetensors"


def render_drawing_array(
    engine: BirdSketchSDXLEngine,
    rgb: np.ndarray,
    bird_mask: np.ndarray | None = None,
    target_w: int = 512,
    target_h: int = 512,
    crop_mode: bool = False,
    strength: float = 0.70,
    bird_strength: float = 0.50,
    image_guidance_scale: float = 3.2,
    text_guidance_scale: float = 3.5,
    guidance_rescale: float = 0.35,
    steps: int = 28,
) -> tuple[np.ndarray, np.ndarray, dict[str, float]]:
    """Run deterministic paired 8-channel SDXL pencil-line inference and consistency post-gate."""
    if bird_mask is None:
        bird_mask = segment_bird(rgb, device=engine.device)

    h, w = rgb.shape[:2]
    if crop_mode:
        x0, y0, x1, y1 = compute_bird_crop(w, h, bird_mask, target_w, target_h)
        rgb = rgb[y0:y1, x0:x1]
        bird_mask = bird_mask[y0:y1, x0:x1]

    fade_mask, render_mask = prepare_bird_masks(rgb, bird_mask)
    photo_rgb = rgb  # the lift washes out a reflection, so water is judged on the original
    rgb = lift_dark_bird(rgb, bird_mask)

    is_wide = (target_w / float(target_h)) > 1.4
    infer_w, infer_h = (1152, 640) if is_wide else (768, 768)

    photo_infer = Image.fromarray(rgb).resize((infer_w, infer_h), Image.Resampling.LANCZOS)
    mask_infer = (cv2.resize(render_mask, (infer_w, infer_h), interpolation=cv2.INTER_LINEAR) >= 0.5).astype(np.float32)
    # the plate gets the full outline: with the eroded one the bird's own rim is shaded as background, a grey halo
    plate_mask = (cv2.resize(fade_mask, (infer_w, infer_h), interpolation=cv2.INTER_LINEAR) >= 0.5).astype(np.float32)
    plate_infer = Image.fromarray(build_clean_white_plate(np.array(photo_infer, dtype=np.uint8), plate_mask))

    pil_out = engine.generate(
        photo_image=photo_infer,
        plate_image=plate_infer,
        bird_mask=mask_infer,
        water_image=Image.fromarray(photo_rgb).resize((infer_w, infer_h), Image.Resampling.LANCZOS),
        strength=strength,
        bird_strength=bird_strength,
        image_guidance_scale=image_guidance_scale,
        text_guidance_scale=text_guidance_scale,
        guidance_rescale=guidance_rescale,
        steps=steps,
        seed=0,
    )

    pred_target = np.array(
        pil_out.resize((target_w, target_h), Image.Resampling.LANCZOS),
        dtype=np.uint8,
    )
    rgb_target = np.array(
        Image.fromarray(rgb).resize((target_w, target_h), Image.Resampling.LANCZOS),
        dtype=np.uint8,
    )
    mask_target = cv2.resize(fade_mask, (target_w, target_h), interpolation=cv2.INTER_LINEAR)
    mask_target = (mask_target >= 0.5).astype(np.float32)

    # Half the chroma comes from the photo so beaks and plumage keep their real colour
    hue_locked = lock_bird_plumage_chrominance(pred_target, rgb_target, mask_target, photo_chroma_weight=0.5)

    # Allow a 5 px margin around bird/legs so freehand pencil strokes on orange/yellow legs are never clipped grey
    gate_mask = cv2.dilate(
        mask_target,
        cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (11, 11)),
        iterations=1,
    )

    out = enforce_neutral_outside_bird(hue_locked, gate_mask)
    out = level_white_paper(out, gate_mask, anchor=220, white_point=246)
    out = fade_background(out, cv2.resize(fade_mask, (target_w, target_h), interpolation=cv2.INTER_LINEAR) >= 0.5,
                          keep=WATER_KEEP if getattr(engine, "water", False) else 0.55)
    out = lighten_bird(out, cv2.resize(fade_mask, (target_w, target_h), interpolation=cv2.INTER_LINEAR) >= 0.5)
    out = enforce_neutral_outside_bird(out, gate_mask)  # LAB round trip can leave a 1-level tint on the paper
    metrics = verify_output_consistency(out, gate_mask, target_w, target_h)
    return out, gate_mask, metrics


def prepare_bird_masks(rgb: np.ndarray, bird_mask: np.ndarray, grow: float = 0.08, erode_px: float = 8.0) -> tuple[np.ndarray, np.ndarray]:
    """Return (fade mask, render mask): both add thin red-orange beaks and legs the segmenter missed;
    the render mask is also eroded because masks bulge past the head and the model draws the background there as a face."""
    h, w = rgb.shape[:2]
    mask = cv2.resize(bird_mask.astype(np.float32), (w, h), interpolation=cv2.INTER_LINEAR)
    scale = max(h, w) / 512.0  # radii were tuned on 512 px covers
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
    warm = ((hsv[..., 0] < 13) | (hsv[..., 0] > 165)) & (hsv[..., 1] > 140) & (hsv[..., 2] > 70)
    d = cv2.distanceTransform(1 - (mask >= 0.5).astype(np.uint8), cv2.DIST_L2, 5) / max(h, w)
    k = max(3, int(round(5 * scale)) | 1)
    add = cv2.dilate((warm & (d < grow)).astype(np.uint8), np.ones((k, k), np.uint8)).astype(np.float32)
    fade_mask = np.maximum(mask, add)
    e = int(round(erode_px * scale)) * 2 + 1
    render_mask = np.maximum(cv2.erode(fade_mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (e, e))), add)
    return fade_mask, render_mask


def lighten_bird(rgb: np.ndarray, bird: np.ndarray, black: float = 0.22, gamma: float = 0.65, chroma: float = 1.35) -> np.ndarray:
    """Lighten the drawn bird toward graphite and pastel; boost colour only where the plumage is already colourful."""
    a = cv2.GaussianBlur(bird.astype(np.float32), (0, 0), 3.0 * rgb.shape[1] / 768)
    lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB).astype(np.float32)
    lum = lab[..., 0] / 255.0
    c = np.hypot(lab[..., 1] - 128, lab[..., 2] - 128)
    vivid = np.clip((c - 15) / 30, 0, 1)  # pale birds (long-tailed tit) stay soft, yellows and reds get richer
    # lightening a vivid orange washes it toward yellow (robin breast), so colourful plumage is lifted less
    lab[..., 0] = (lum + (black + (1 - black) * lum**gamma - lum) * a * (1 - 0.7 * vivid)) * 255.0
    lab[..., 1:] = 128 + (lab[..., 1:] - 128) * (1 + (chroma - 1) * (vivid * a * bird)[..., None])  # never tint the paper
    return cv2.cvtColor(lab.clip(0, 255).astype(np.uint8), cv2.COLOR_LAB2RGB)


def lift_dark_bird(rgb: np.ndarray, bird_mask: np.ndarray, target: float = 0.6, min_gamma: float = 0.7) -> np.ndarray:
    """Brighten an under-exposed (often backlit) bird toward the light graphite look; the gamma floor keeps black birds black."""
    m = cv2.resize(bird_mask.astype(np.float32), rgb.shape[1::-1]) >= 0.5
    if not m.any():
        return rgb
    lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB).astype(np.float32)
    lum = lab[..., 0] / 255.0
    mean = float(lum[m].mean())
    gamma = min(1.0, max(min_gamma, np.log(target) / np.log(max(mean, 1e-3))))
    lab[..., 0] = (lum**gamma) * 255.0
    return cv2.cvtColor(lab.clip(0, 255).astype(np.uint8), cv2.COLOR_LAB2RGB)


def fade_background(rgb: np.ndarray, bird: np.ndarray, reach: float = 0.45, keep: float = 0.55) -> np.ndarray:
    """Lighten background ink with distance from the bird so the bird stands out and the edges reach white paper."""
    h, w = rgb.shape[:2]
    m = bird.astype(np.uint8)
    d = cv2.distanceTransform(1 - m, cv2.DIST_L2, 5) / max(h, w)
    k = np.where(m > 0, 1.0, keep * np.clip(1 - d / reach, 0, 1) ** 1.5).astype(np.float32)
    k = cv2.GaussianBlur(k, (0, 0), 3 * max(h, w) / 512.0)[..., None]
    return (255 - (255 - rgb.astype(np.float32)) * k).round().astype(np.uint8)


def _maybe_sync_gallery_copies(out_path: Path) -> None:
    repo_root = Path(__file__).resolve().parents[2]
    gallery_dir = (repo_root / "public" / "gallery").resolve()
    resolved = out_path.resolve()
    if (
        resolved.parent == gallery_dir
        and resolved.name.endswith(".jpg")
        and not resolved.name.endswith(".card.jpg")
    ):
        subprocess.run(
            ["yarn", "--cwd", str(repo_root), "optimize-images"],
            check=True,
        )


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Render a deterministic PR #90-style bird pencil drawing locally."
    )
    parser.add_argument("input", type=Path, help="Path to source bird photo")
    parser.add_argument("--out", type=Path, required=True, help="Output JPEG path")
    parser.add_argument(
        "--card",
        action="store_true",
        help="Render a 1200x630 share card instead of a 512x512 square cover",
    )
    parser.add_argument(
        "--crop",
        action="store_true",
        help="Auto-crop a full uncropped photo around the detected bird before drawing",
    )
    parser.add_argument(
        "--weights",
        type=Path,
        default=DEFAULT_WEIGHTS,
        help="Path to bird-sketch-lora.safetensors adapter",
    )
    parser.add_argument(
        "--image-guidance",
        type=float,
        default=3.2,
        help="Paired photo latent guidance scale (default: 3.2)",
    )
    parser.add_argument(
        "--text-guidance",
        type=float,
        default=3.5,
        help="PR #90 pencil linework style guidance scale (default: 3.5)",
    )
    parser.add_argument("--quality", type=int, default=85, help="JPEG quality (default: 85)")
    parser.add_argument(
        "--no-sync-copies",
        action="store_true",
        help="Skip running yarn optimize-images when writing a cover into public/gallery/",
    )
    args = parser.parse_args()

    if not args.weights.exists():
        raise FileNotFoundError(
            f"Adapter weights not found at {args.weights}. Run `yarn bird:train` first."
        )

    target_w, target_h = (1200, 630) if args.card else (512, 512)
    rgb, icc = load_rgb_and_icc(args.input)

    device = select_device()
    engine = BirdSketchSDXLEngine(args.weights, device=device)

    out_rgb, _, metrics = render_drawing_array(
        engine,
        rgb,
        target_w=target_w,
        target_h=target_h,
        crop_mode=args.crop,
        image_guidance_scale=args.image_guidance,
        text_guidance_scale=args.text_guidance,
    )
    save_jpeg_with_icc(out_rgb, args.out, icc, quality=args.quality)

    if not args.no_sync_copies:
        _maybe_sync_gallery_copies(args.out)

    print(
        f"bird-draw: wrote {args.out} ({target_w}x{target_h}, "
        f"bg_drift={metrics['max_bg_color_drift']:.1f}, "
        f"corner_paper={metrics['corner_paper_mean']:.1f})"
    )


if __name__ == "__main__":
    main()
