from __future__ import annotations

import argparse
import os
import re
import subprocess
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from masks import (
    compute_bird_crop,
    enforce_neutral_outside_bird,
    load_rgb_and_icc,
    save_jpeg_with_icc,
    segment_bird,
    select_device,
    verify_output_consistency,
)
from model import BirdFlux3Engine

DEFAULT_LORA = Path.home() / ".cache" / "bird-draw" / "bird_flux3_v2.safetensors"


def plain_sky(rgb: np.ndarray, bird: np.ndarray) -> np.ndarray:
    """Flat background (sky, haze) away from the bird: low local texture in a 15 px window."""
    g = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY).astype(np.float32)
    sd = np.sqrt(np.maximum(cv2.blur(g * g, (15, 15)) - cv2.blur(g, (15, 15)) ** 2, 0))
    flat = (sd < 4) & ~(cv2.dilate(bird.astype(np.uint8), np.ones((15, 15), np.uint8)) > 0)
    return cv2.morphologyEx(flat.astype(np.uint8), cv2.MORPH_OPEN, np.ones((9, 9), np.uint8)) > 0


def crispen_pencil(rgb: np.ndarray, mask: np.ndarray, paper_gamma: float = 1.7, amount: float = 0.8) -> np.ndarray:
    """FLUX.3 draws the surroundings faint and the strokes soft: darken graphite outside the bird (L^1.7 keeps white
    paper white) and sharpen the strokes everywhere, for the crisp field-sketch look of the current blog drawings."""
    lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB).astype(np.float32)
    lum = lab[..., 0] / 255
    outside = 1 - cv2.GaussianBlur((mask > 0).astype(np.float32), (0, 0), 2)
    lum = lum ** (1 + (paper_gamma - 1) * outside)
    lum = lum + amount * (lum - cv2.GaussianBlur(lum, (0, 0), 1.0))
    lab[..., 0] = lum.clip(0, 1) * 255
    return cv2.cvtColor(lab.clip(0, 255).astype(np.uint8), cv2.COLOR_LAB2RGB)


def species_from_filename(path: Path) -> str:
    """BirdGreatTit.jpg / great-tit.jpg -> "great tit"."""
    stem = path.stem.split(".")[0]
    if stem.startswith("Bird"):
        stem = stem[4:]
    stem = re.sub(r"(?<!^)(?=[A-Z])", " ", stem)  # CamelCase -> words
    return re.sub(r"[-_]+", " ", stem).strip().lower()


def render_drawing_array(
    engine: BirdFlux3Engine,
    rgb: np.ndarray,
    species: str,
    bird_mask: np.ndarray | None = None,
    target_w: int = 512,
    target_h: int = 512,
    crop_mode: bool = False,
    white_sky: bool = True,
    strength: float = 0.97,
) -> tuple[np.ndarray, np.ndarray, dict[str, float]]:
    """Draw with FLUX.3 + bird LoRA, keeping the model's own colours; only the paper is forced neutral."""
    if bird_mask is None:
        bird_mask = segment_bird(rgb, device=engine.device)

    h, w = rgb.shape[:2]
    if crop_mode:
        x0, y0, x1, y1 = compute_bird_crop(w, h, bird_mask, target_w, target_h)
        rgb = rgb[y0:y1, x0:x1]
        bird_mask = bird_mask[y0:y1, x0:x1]

    draw_w, draw_h = (1216, 640) if (target_w / float(target_h)) > 1.4 else (1024, 1024)
    # Bird area starts from the noised photo (held while t > 0.97) to keep its pose, head and beak; the rest from
    # noise, except plain sky, which starts from white paper so the model doesn't invent ground under flying birds.
    bird = bird_mask >= 0.5
    sky = plain_sky(rgb, bird) if white_sky else np.zeros_like(bird)
    init = rgb.copy()
    init[sky] = 255
    drawn = engine.generate(
        Image.fromarray(rgb), species, width=draw_w, height=draw_h,
        strength=strength, init=Image.fromarray(init), init_mask=bird | sky,
    )
    drawn = np.array(drawn.resize((target_w, target_h), Image.Resampling.LANCZOS), dtype=np.uint8)
    mask = cv2.resize(bird_mask.astype(np.float32), (target_w, target_h), interpolation=cv2.INTER_LINEAR)
    mask = (mask >= 0.5).astype(np.float32)

    # Allow a 5 px margin around bird/legs so freehand pencil strokes on orange/yellow legs are never clipped grey
    gate_mask = cv2.dilate(
        mask,
        cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (11, 11)),
        iterations=1,
    )
    # Crispen before the neutral gate: its LAB round trip can leave a 1-unit tint on the paper.
    out = enforce_neutral_outside_bird(crispen_pencil(drawn, mask), gate_mask)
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
        description="Render a FLUX.3 klein bird pencil drawing locally."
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
        "--species",
        default=None,
        help="Species name for the prompt (default: derived from the input file name)",
    )
    parser.add_argument(
        "--lora",
        type=Path,
        default=Path(os.environ.get("BIRD_DRAW_LORA", DEFAULT_LORA)),
        help="Path to the bird LoRA .safetensors (default: $BIRD_DRAW_LORA or ~/.cache/bird-draw/bird_flux3_v2.safetensors)",
    )
    parser.add_argument("--quality", type=int, default=85, help="JPEG quality (default: 85)")
    parser.add_argument(
        "--no-sync-copies",
        action="store_true",
        help="Skip running yarn optimize-images when writing a cover into public/gallery/",
    )
    args = parser.parse_args()

    if not args.lora.exists():
        raise FileNotFoundError(
            f"Bird LoRA not found at {args.lora}. Train it with ai-toolkit "
            "(see training/bird_flux3.yaml) or point --lora / BIRD_DRAW_LORA at the file."
        )

    species = args.species or species_from_filename(args.input)
    target_w, target_h = (1200, 630) if args.card else (512, 512)
    rgb, icc = load_rgb_and_icc(args.input)

    engine = BirdFlux3Engine(args.lora, device=select_device())
    out_rgb, _, metrics = render_drawing_array(
        engine,
        rgb,
        species,
        target_w=target_w,
        target_h=target_h,
        crop_mode=args.crop,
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
