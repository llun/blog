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

DEFAULT_WEIGHTS = Path(__file__).resolve().parent / "weights" / "bird-sketch-lora.safetensors"


def render_drawing_array(
    engine: BirdSketchSDXLEngine,
    rgb: np.ndarray,
    bird_mask: np.ndarray | None = None,
    target_w: int = 512,
    target_h: int = 512,
    crop_mode: bool = False,
    strength: float = 0.66,
    image_guidance_scale: float = 2.0,
    text_guidance_scale: float = 6.0,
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

    is_wide = (target_w / float(target_h)) > 1.4
    infer_w, infer_h = (1152, 640) if is_wide else (768, 768)

    photo_infer = Image.fromarray(rgb).resize((infer_w, infer_h), Image.Resampling.LANCZOS)
    mask_infer = (cv2.resize(bird_mask, (infer_w, infer_h), interpolation=cv2.INTER_LINEAR) >= 0.5).astype(np.float32)
    plate_infer = Image.fromarray(build_clean_white_plate(np.array(photo_infer, dtype=np.uint8), mask_infer))

    pil_out = engine.generate(
        photo_image=photo_infer,
        plate_image=plate_infer,
        strength=strength,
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
    mask_target = cv2.resize(bird_mask, (target_w, target_h), interpolation=cv2.INTER_LINEAR)
    mask_target = (mask_target >= 0.5).astype(np.float32)

    # Preserve 92%+ of the model's native coloured-pencil stroke chroma while guarding unseen species against hue flips
    hue_locked = lock_bird_plumage_chrominance(pred_target, rgb_target, mask_target, photo_chroma_weight=0.08)

    # Allow a 5 px margin around bird/legs so freehand pencil strokes on orange/yellow legs are never clipped grey
    gate_mask = cv2.dilate(
        mask_target,
        cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (11, 11)),
        iterations=1,
    )

    out = enforce_neutral_outside_bird(hue_locked, gate_mask)
    out = level_white_paper(out, gate_mask, anchor=220, white_point=246)
    metrics = verify_output_consistency(out, gate_mask, target_w, target_h)
    return out, gate_mask, metrics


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
        default=1.8,
        help="Paired photo latent guidance scale (default: 1.8)",
    )
    parser.add_argument(
        "--text-guidance",
        type=float,
        default=6.0,
        help="PR #90 pencil linework style guidance scale (default: 6.0)",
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
