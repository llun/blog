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
    lock_bird_plumage_chrominance,
    save_jpeg_with_icc,
    segment_bird,
    select_device,
    verify_output_consistency,
)
from model import BirdFlux3Engine

DEFAULT_LORA = Path.home() / ".cache" / "bird-draw" / "bird_flux3_v1.safetensors"


def remove_surround_cast(photo: np.ndarray, mask: np.ndarray, strength: float = 0.5) -> np.ndarray:
    """Take out the part of the bird's photo colour that is light bounced off its surroundings (leaves, sky)."""
    m = mask > 0
    lab = cv2.cvtColor(photo, cv2.COLOR_RGB2LAB).astype(np.float32)
    ring = cv2.dilate(m.astype(np.uint8), np.ones((41, 41), np.uint8)) > 0
    bg = ring & ~(cv2.dilate(m.astype(np.uint8), np.ones((9, 9), np.uint8)) > 0)
    if not bg.any() or not m.any():
        return photo
    bab = lab[..., 1:][bg].mean(0) - 128
    fab = lab[..., 1:][m].mean(0) - 128
    bc, fc = float(np.hypot(*bab)), float(np.hypot(*fab))
    cos = float(bab @ fab) / max(bc * fc, 1e-6)
    k = np.clip((bc - 8) / 20, 0, 1) * np.clip((cos - 0.5) / 0.4, 0, 1)  # strong surroundings of the same hue
    u = bab / max(bc, 1e-6)
    p = np.clip((lab[..., 1:] - 128) @ u, 0, strength * k * max(0.0, float(fab @ u)))  # never past neutral
    lab[..., 1:] -= p[..., None] * u * m[..., None]
    return cv2.cvtColor(lab.clip(0, 255).astype(np.uint8), cv2.COLOR_LAB2RGB)


def fill_edge_colour(photo: np.ndarray, mask: np.ndarray) -> np.ndarray:
    """Replace the photo colour in a thin band inside the bird's outline with the colour just inside it,
    so sky or leaves caught at the mask edge don't paint a coloured fringe on the drawing."""
    m = (mask > 0).astype(np.uint8)
    k = max(3, photo.shape[1] // 150) | 1
    inner = cv2.erode(m, np.ones((2 * k + 1, 2 * k + 1), np.uint8))  # k px in from the outline
    band = (m > 0) & (inner == 0)
    if not band.any() or not inner.any():
        return photo
    # Label of the nearest inner pixel for every pixel, then copy that pixel's colour into the band.
    _, labels = cv2.distanceTransformWithLabels(1 - inner, cv2.DIST_L2, 3, labelType=cv2.DIST_LABEL_PIXEL)
    src = np.zeros((labels.max() + 1, 2), np.int64)
    iy, ix = np.nonzero(inner)
    src[labels[iy, ix]] = np.stack([iy, ix], 1)
    by, bx = np.nonzero(band)
    near = src[labels[by, bx]]
    lab = cv2.cvtColor(photo, cv2.COLOR_RGB2LAB)
    lab[by, bx, 1:] = lab[near[:, 0], near[:, 1], 1:]
    return cv2.cvtColor(lab, cv2.COLOR_LAB2RGB)


def lift_dark_bird_colour(photo: np.ndarray, drawn: np.ndarray, mask: np.ndarray) -> np.ndarray:
    """Scale photo chroma by how much lighter the drawing is (max 3x), so a backlit bird's faint hue survives."""
    pl = cv2.cvtColor(photo, cv2.COLOR_RGB2LAB).astype(np.float32)
    dl = cv2.cvtColor(drawn, cv2.COLOR_RGB2LAB).astype(np.float32)
    g = np.clip(cv2.GaussianBlur(dl[..., 0], (0, 0), 4) / np.maximum(cv2.GaussianBlur(pl[..., 0], (0, 0), 4), 20), 1, 3)
    ab = pl[..., 1:] - 128
    m = mask > 0
    bg = ~(cv2.dilate(m.astype(np.uint8), np.ones((41, 41), np.uint8)) > 0)
    # Don't lift the part of the colour that points toward the surroundings' hue: sky or leaf colour bled into
    # dark feathers is not tripled. The opposite side (a kite's rufous against blue sky) is lifted.
    u = ab[bg].mean(0) if bg.any() else np.zeros(2, np.float32)
    u = u / np.hypot(*u) if np.hypot(*u) >= 8 else np.zeros(2, np.float32)
    along = np.maximum(ab @ u, 0)[..., None] * u
    pl[..., 1:] = 128 + along + (ab - along) * (1 + (g[..., None] - 1) * m[..., None])
    return cv2.cvtColor(pl.clip(0, 255).astype(np.uint8), cv2.COLOR_LAB2RGB)


def plain_sky(rgb: np.ndarray, bird: np.ndarray) -> np.ndarray:
    """Flat background (sky, haze) away from the bird: low local texture in a 15 px window."""
    g = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY).astype(np.float32)
    sd = np.sqrt(np.maximum(cv2.blur(g * g, (15, 15)) - cv2.blur(g, (15, 15)) ** 2, 0))
    flat = (sd < 4) & ~(cv2.dilate(bird.astype(np.uint8), np.ones((15, 15), np.uint8)) > 0)
    return cv2.morphologyEx(flat.astype(np.uint8), cv2.MORPH_OPEN, np.ones((9, 9), np.uint8)) > 0


def neutralise_sky_colour(out: np.ndarray, photo: np.ndarray, mask: np.ndarray) -> np.ndarray:
    """Grey out drawn colour wherever the photo has the surroundings' colour, inside the bird too: wingtips and
    outline pixels the model tints sky-blue or purple from the reference photo."""
    m = mask > 0
    pl = cv2.cvtColor(photo, cv2.COLOR_RGB2LAB).astype(np.float32)
    bg = ~(cv2.dilate(m.astype(np.uint8), np.ones((41, 41), np.uint8)) > 0)
    if bg.sum() < 100:
        return out
    bab = pl[..., 1:][bg].mean(0)
    bl = pl[..., 0][bg].mean()
    bc = float(np.hypot(*(bab - 128)))
    if bc < 8:  # grey/white surroundings: nothing to leak
        return out
    # Radius shrinks with dull surroundings, so a robin's muted brown back isn't greyed against olive leaves.
    radius = min(20.0, 0.6 * bc)
    skyish = (np.hypot(*(pl[..., 1:] - bab).transpose(2, 0, 1)) < radius) & (np.abs(pl[..., 0] - bl) < 40)
    skyish = cv2.dilate(skyish.astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
    ol = cv2.cvtColor(out, cv2.COLOR_RGB2LAB)
    ol[..., 1:][skyish] = 128
    return cv2.cvtColor(ol, cv2.COLOR_LAB2RGB)


def darken_bird(rgb: np.ndarray, mask: np.ndarray, gamma: float = 1.45) -> np.ndarray:
    """FLUX.3 draws birds lighter than the repo drawings; L^1.45 inside the bird fits them best."""
    lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB).astype(np.float32)
    lab[..., 0] = np.where(mask > 0, 255 * (lab[..., 0] / 255) ** gamma, lab[..., 0])
    return cv2.cvtColor(lab.clip(0, 255).astype(np.uint8), cv2.COLOR_LAB2RGB)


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
    """Draw with FLUX.3 + bird LoRA, then lock the bird to the photo hue and darken it to the repo tone."""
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
    photo = np.array(
        Image.fromarray(rgb).resize((target_w, target_h), Image.Resampling.LANCZOS),
        dtype=np.uint8,
    )
    mask = cv2.resize(bird_mask.astype(np.float32), (target_w, target_h), interpolation=cv2.INTER_LINEAR)
    mask = (mask >= 0.5).astype(np.float32)

    # Half the chroma comes from the photo so beaks and plumage keep their real colour
    ref = lift_dark_bird_colour(fill_edge_colour(remove_surround_cast(photo, mask), mask), drawn, mask)
    out = darken_bird(lock_bird_plumage_chrominance(drawn, ref, mask), mask)

    # Allow a 5 px margin around bird/legs so freehand pencil strokes on orange/yellow legs are never clipped grey
    gate_mask = cv2.dilate(
        mask,
        cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (11, 11)),
        iterations=1,
    )
    # Crispen before the neutral gate: its LAB round trip can leave a 1-unit tint on the paper.
    out = enforce_neutral_outside_bird(crispen_pencil(neutralise_sky_colour(out, photo, mask), mask), gate_mask)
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
        help="Path to the bird LoRA .safetensors (default: $BIRD_DRAW_LORA or ~/.cache/bird-draw/bird_flux3_v1.safetensors)",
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
