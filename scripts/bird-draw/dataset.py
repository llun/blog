from __future__ import annotations

import io
import json
import subprocess
from pathlib import Path
import cv2
import numpy as np
from PIL import Image

from masks import (
    compute_focus_map,
    level_white_paper,
    segment_bird,
    select_device,
)

PHOTO_COMMIT = "e020c9e"
GROK_COMMIT = "698fe80"

# Share cards re-cropped from different/wider album photos in PR #88/#90:
# still valid PR #90 style targets for SDXL Style LoRA training, flagged so paired comparisons know.
RE_CROPPED_CARDS = {
    "BirdRedBreastedGoose.card.jpg",
    "BirdSongThrush.card.jpg",
    "BirdEuropeanGreenfinch.card.jpg",
    "BirdCollaredKingfisher.card.jpg",
    "BirdRedKite.card.jpg",
    "BirdBlackKite.card.jpg",
    "BirdCommonLinnet.card.jpg",
    "BirdEuropeanTreecreeper.card.jpg",
    "BirdCommonRaven.card.jpg",
    "BirdCrimsonRosella.card.jpg",
    "BirdEurasianJackdaw.card.jpg",
    "BirdBuffyFishOwl.card.jpg",
    "BirdMandarinDuck.card.jpg",
    "BirdSulphurCrestedCockatoo.card.jpg",
    "BirdPaintedStork.card.jpg",
    "BirdBlueTit.card.jpg",
    "BirdCommonChaffinch.card.jpg",
    "BirdGreenWoodpecker.card.jpg",
    "BirdShortToedTreecreeper.card.jpg",
    "BirdCommonRedshank.card.jpg",
}

# Lush field-sketch exemplars weighted 3x during SDXL LoRA training (Robin, Tits,
# Great Spotted Woodpecker, Redshank, and matching botanical graphite-hatching drawings).
EXEMPLAR_SPECIES = [
    "BirdEuropeanRobin",
    "BirdBlueTit",
    "BirdGreatTit",
    "BirdLongTailedTit",
    "BirdGreatSpottedWoodpecker",
    "BirdCommonRedshank",
    "BirdEurasianNuthatch",
    "BirdMiddleSpottedWoodpecker",
    "BirdSongThrush",
    "BirdEuropeanGoldfinch",
    "BirdCommonChaffinch",
    "BirdEuropeanTreecreeper",
    "BirdShortToedTreecreeper",
    "BirdEurasianBlackcap",
]

# 5 diverse completely unseen held-out species for zero-leakage evaluation,
# freeing 54 of the 59 species (108 drawings) for training.
HELDOUT_SPECIES = [
    "BirdCommonKingfisher",
    "BirdCollaredKingfisher",
    "BirdGreatCrestedGrebe",
    "BirdGreenWoodpecker",
    "BirdWhinchat",
]

# The 4 specific target-style reference species requested by the user for visual check.
STYLE_ANCHOR_SPECIES = [
    "BirdEuropeanRobin",
    "BirdBlueTit",
    "BirdGreatSpottedWoodpecker",
    "BirdCommonRedshank",
]


def _git_list_bird_jpegs(repo_root: Path, commit: str) -> list[str]:
    out = subprocess.check_output(
        ["git", "-C", str(repo_root), "ls-tree", "--name-only", f"{commit}:public/gallery"],
        text=True,
    )
    return sorted(
        name
        for name in out.splitlines()
        if name.startswith("Bird") and name.endswith(".jpg")
    )


def _git_read_rgb(repo_root: Path, commit: str, filename: str) -> np.ndarray:
    raw = subprocess.check_output(
        ["git", "-C", str(repo_root), "show", f"{commit}:public/gallery/{filename}"]
    )
    with Image.open(io.BytesIO(raw)) as im:
        return np.array(im.convert("RGB"), dtype=np.uint8)


def _species_key(filename: str) -> str:
    if filename.endswith(".card.jpg"):
        return filename[: -len(".card.jpg")]
    return filename[: -len(".jpg")]


def _neutralize_warm_paper_only(grok_rgb: np.ndarray, mask_photo: np.ndarray) -> np.ndarray:
    """
    Neutralize subtle warm paper tint (chroma <= 18 outside bird mask) to exact R=G=B
    without ever erasing intentional high-chroma legs/plumage shifted slightly from the photo.
    """
    out = grok_rgb.copy()
    chroma = out.max(axis=2).astype(np.int16) - out.min(axis=2).astype(np.int16)
    warm_paper = (mask_photo < 0.5) & (chroma <= 18)
    lum = np.round(
        0.299 * out[..., 0].astype(np.float32)
        + 0.587 * out[..., 1].astype(np.float32)
        + 0.114 * out[..., 2].astype(np.float32)
    ).clip(0, 255).astype(np.uint8)
    out[warm_paper, 0] = lum[warm_paper]
    out[warm_paper, 1] = lum[warm_paper]
    out[warm_paper, 2] = lum[warm_paper]
    # Level paper background >=245 to pure 255 outside coloured bird pixels
    bird_like = (mask_photo >= 0.5) | (chroma > 18)
    return level_white_paper(out, bird_like.astype(np.float32), anchor=218, white_point=246)


def build_dataset(repo_root: Path, out_dir: Path, force: bool = False) -> dict:
    """Extract PR #90 drawings and source photos + masks from git."""
    manifest_path = out_dir / "manifest.json"
    if manifest_path.exists() and not force:
        return json.loads(manifest_path.read_text())

    device = select_device()
    photo_names = set(_git_list_bird_jpegs(repo_root, PHOTO_COMMIT))
    grok_names = set(_git_list_bird_jpegs(repo_root, GROK_COMMIT))
    common_names = sorted(photo_names & grok_names)

    pairs_dir = out_dir / "pairs"
    pairs_dir.mkdir(parents=True, exist_ok=True)

    kept: list[dict] = []
    exemplar_set = set(EXEMPLAR_SPECIES)

    for idx, filename in enumerate(common_names, start=1):
        photo_rgb = _git_read_rgb(repo_root, PHOTO_COMMIT, filename)
        grok_rgb = _git_read_rgb(repo_root, GROK_COMMIT, filename)
        if photo_rgb.shape != grok_rgb.shape:
            continue

        is_recropped = filename in RE_CROPPED_CARDS
        mask_photo = segment_bird(photo_rgb, device=device)
        clean_target = _neutralize_warm_paper_only(grok_rgb, mask_photo)
        focus_map = compute_focus_map(photo_rgb)

        stem = filename[: -len(".jpg")]
        photo_path = pairs_dir / f"{stem}.photo.png"
        target_path = pairs_dir / f"{stem}.target.png"
        mask_path = pairs_dir / f"{stem}.mask.png"
        focus_path = pairs_dir / f"{stem}.focus.png"

        Image.fromarray(photo_rgb).save(photo_path)
        Image.fromarray(clean_target).save(target_path)
        Image.fromarray((mask_photo * 255.0).round().astype(np.uint8)).save(mask_path)
        Image.fromarray((focus_map * 255.0).round().astype(np.uint8)).save(focus_path)

        species = _species_key(filename)
        is_card = filename.endswith(".card.jpg")
        split = "val" if species in HELDOUT_SPECIES else "train"
        weight = 3 if species in exemplar_set else 1
        kept.append(
            {
                "file": filename,
                "species": species,
                "is_card": is_card,
                "aligned_pair": not is_recropped,
                "split": split,
                "weight": weight,
                "photo": str(photo_path.relative_to(out_dir)),
                "target": str(target_path.relative_to(out_dir)),
                "mask": str(mask_path.relative_to(out_dir)),
                "focus": str(focus_path.relative_to(out_dir)),
            }
        )
        if idx % 30 == 0 or idx == len(common_names):
            print(f"[dataset] processed {idx}/{len(common_names)} (total={len(kept)})", flush=True)

    summary = {
        "photo_commit": PHOTO_COMMIT,
        "grok_commit": GROK_COMMIT,
        "heldout_species": HELDOUT_SPECIES,
        "exemplar_species": EXEMPLAR_SPECIES,
        "style_anchor_species": STYLE_ANCHOR_SPECIES,
        "train_count": sum(1 for x in kept if x["split"] == "train"),
        "val_count": sum(1 for x in kept if x["split"] == "val"),
        "kept": kept,
    }
    manifest_path.write_text(json.dumps(summary, indent=2) + "\n")
    return summary


if __name__ == "__main__":
    repo = Path(__file__).resolve().parents[2]
    cache_dir = repo / ".cache" / "bird-draw" / "dataset"
    info = build_dataset(repo, cache_dir, force=True)
    print(f"Dataset ready: train={info['train_count']}, val={info['val_count']}")
