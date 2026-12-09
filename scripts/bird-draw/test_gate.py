from __future__ import annotations

from pathlib import Path
import cv2
import numpy as np
from PIL import Image, ImageCms
import pytest

from draw import (
    crispen_pencil,
    darken_bird,
    fill_edge_colour,
    lift_dark_bird_colour,
    neutralise_sky_colour,
    remove_surround_cast,
    species_from_filename,
)
from flux3.transformer import rope, rope_on_cpu
from masks import (
    compute_bird_crop,
    enforce_neutral_outside_bird,
    load_rgb_and_icc,
    lock_bird_plumage_chrominance,
    save_jpeg_with_icc,
    verify_output_consistency,
)
from model import merge_lora


def test_enforce_neutral_outside_bird_zeros_warm_tint_and_keeps_bird_colour():
    h, w = 128, 128
    rgb = np.full((h, w, 3), [250, 240, 210], dtype=np.uint8)
    bird_mask = np.zeros((h, w), dtype=np.float32)
    bird_mask[40:88, 40:88] = 1.0
    rgb[40:88, 40:88] = [235, 120, 30]

    out = enforce_neutral_outside_bird(rgb, bird_mask)

    centre = out[64, 64]
    assert int(centre[0]) - int(centre[2]) > 150
    metrics = verify_output_consistency(out, bird_mask, w, h)
    assert metrics["max_bg_color_drift"] == 0.0
    assert out[5, 5, 0] == out[5, 5, 1] == out[5, 5, 2]
    with pytest.raises(AssertionError, match="not strictly neutral"):
        verify_output_consistency(rgb, bird_mask, w, h)


def test_compute_bird_crop_centres_and_rejects_clipped_bird():
    h, w = 1000, 1600
    mask = np.zeros((h, w), dtype=np.float32)
    mask[300:700, 900:1300] = 1.0

    x0, y0, x1, y1 = compute_bird_crop(w, h, mask, 512, 512)
    assert (x1 - x0) == (y1 - y0)
    assert abs((x0 + x1) / 2 - 1100) <= 1  # centred on the bird, not the frame
    assert x0 <= 900 and x1 >= 1300
    assert y0 <= 300 and y1 >= 700

    cx0, cy0, cx1, cy1 = compute_bird_crop(w, h, mask, 1200, 630)
    assert abs(((cx1 - cx0) / (cy1 - cy0)) - (1200 / 630)) < 0.01
    assert cx0 <= 900 and cx1 >= 1300

    clipped = np.zeros((h, w), dtype=np.float32)
    clipped[0:400, 500:900] = 1.0
    with pytest.raises(ValueError, match="clips bird"):
        compute_bird_crop(w, h, clipped, 512, 512)


def test_icc_profile_roundtrip(tmp_path: Path):
    srgb_profile = ImageCms.createProfile("sRGB")
    icc_bytes = ImageCms.ImageCmsProfile(srgb_profile).tobytes()

    rgb = np.full((64, 64, 3), 255, dtype=np.uint8)
    rgb[16:48, 8:28:2] = 40
    src_path = tmp_path / "in.jpg"
    out_path = tmp_path / "out.jpg"

    Image.fromarray(rgb).save(src_path, format="JPEG", quality=92, icc_profile=icc_bytes)
    loaded_rgb, loaded_icc = load_rgb_and_icc(src_path)
    assert loaded_icc == icc_bytes

    save_jpeg_with_icc(loaded_rgb, out_path, loaded_icc, quality=85)
    _, saved_icc = load_rgb_and_icc(out_path)
    assert saved_icc == icc_bytes


def test_lock_chrominance_fixes_hallucinated_hue_and_preserves_paper_tooth():
    h, w = 96, 96
    photo = np.full((h, w, 3), 255, dtype=np.uint8)
    photo[24:72, 24:72] = [110, 145, 55]
    photo[36:56, 36:56] = [235, 235, 235]
    bird_mask = np.zeros((h, w), dtype=np.float32)
    bird_mask[24:72, 24:72] = 1.0

    drawn = np.full((h, w, 3), 255, dtype=np.uint8)
    drawn[24:72, 24:72] = [185, 110, 45]
    drawn[36:56, 36:56] = [220, 145, 70]
    # Bright white paper tooth streak inside coloured feathers stays clean white
    drawn[30, 28:34] = [250, 250, 250]

    locked = lock_bird_plumage_chrominance(drawn, photo, bird_mask)

    assert int(locked[28, 28, 1]) >= int(locked[28, 28, 0])
    assert abs(int(locked[46, 46, 0]) - int(locked[46, 46, 2])) <= 15
    assert int(locked[30, 30].min()) >= 242


def test_merge_lora_adds_scaled_outer_product():
    import torch

    linear = torch.nn.Linear(4, 3, bias=False)
    a = torch.randn(2, 4)
    b = torch.randn(3, 2)
    before = linear.weight.detach().clone()

    merged = merge_lora(linear, {"lora_A.weight": a, "lora_B.weight": b}, 0.5)

    assert merged == 1
    assert torch.allclose(linear.weight, before + 0.5 * (b @ a))


def _ab(rgb):
    lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB).astype(np.float32)
    return lab[..., 1:] - 128


def test_remove_surround_cast_takes_green_out_of_a_bird_among_leaves():
    photo = np.zeros((80, 80, 3), np.uint8)
    photo[:] = (40, 160, 40)  # leaves
    photo[30:50, 30:50] = (150, 160, 110)  # olive-tinted bird
    mask = np.zeros((80, 80), np.float32)
    mask[30:50, 30:50] = 1
    out = remove_surround_cast(photo, mask, strength=1.0)
    assert _ab(out)[40, 40, 0] > _ab(photo)[40, 40, 0]  # less green
    assert (out[0, 0] == photo[0, 0]).all()  # surroundings untouched


def test_remove_surround_cast_stops_at_the_mean_cast():
    photo = np.full((80, 80, 3), (90, 150, 70), np.uint8)  # green leaves
    photo[30:50, 30:50] = (150, 160, 110)  # olive-tinted bird
    photo[30:50, 45:50] = (90, 200, 60)  # one strongly green patch
    mask = np.zeros((80, 80), np.float32)
    mask[30:50, 30:50] = 1
    out = remove_surround_cast(photo, mask, strength=1.0)
    removed = _ab(photo)[40, 47] - _ab(out)[40, 47]
    mean_cast = _ab(photo)[30:50, 30:50].reshape(-1, 2).mean(0)
    assert np.hypot(*removed) <= np.hypot(*mean_cast) + 2  # clamped: no more than the bird's own mean cast
    assert np.hypot(*_ab(out)[40, 47]) > 10  # the green patch keeps its own colour


def test_fill_edge_colour_replaces_sky_at_the_outline():
    photo = np.zeros((60, 60, 3), np.uint8)
    photo[:] = (60, 120, 220)  # sky
    photo[20:40, 20:40] = (230, 225, 215)  # pale bird
    mask = np.zeros((60, 60), np.float32)
    mask[18:42, 18:42] = 1  # outline 2 px too big: catches sky
    out = fill_edge_colour(photo, mask)
    assert abs(_ab(out)[18, 30, 1]) < abs(_ab(photo)[18, 30, 1]) / 2  # far less blue at the edge
    assert np.abs(out[30, 30].astype(int) - photo[30, 30]).max() <= 2  # inside: only LAB round-trip error


def test_lift_and_darken_only_touch_the_bird():
    photo = np.full((40, 40, 3), (60, 50, 45), np.uint8)  # dark brown bird
    drawn = np.full((40, 40, 3), 200, np.uint8)
    mask = np.zeros((40, 40), np.float32)
    mask[10:30, 10:30] = 1
    lifted = lift_dark_bird_colour(photo, drawn, mask)
    assert np.hypot(*_ab(lifted)[20, 20]) > np.hypot(*_ab(photo)[20, 20])
    dark = darken_bird(drawn, mask)
    assert dark[20, 20, 0] < 200 and (dark[0, 0] == 200).all()


def test_lift_keeps_brown_against_blue_sky_but_not_sky_bleed():
    photo = np.full((80, 80, 3), (90, 140, 220), np.uint8)  # blue sky
    photo[30:50, 30:40] = (70, 62, 30)  # dark brown feathers, the hue opposite the sky
    photo[30:50, 40:50] = (45, 50, 75)  # dark feathers tinted by the sky
    drawn = np.full((80, 80, 3), 200, np.uint8)
    mask = np.zeros((80, 80), np.float32)
    mask[30:50, 30:50] = 1
    lifted = lift_dark_bird_colour(photo, drawn, mask)
    assert np.hypot(*_ab(lifted)[40, 33]) > 1.5 * np.hypot(*_ab(photo)[40, 33])  # brown lifted
    assert np.hypot(*_ab(lifted)[40, 47]) < 1.2 * np.hypot(*_ab(photo)[40, 47])  # sky tint not


def _lab_rgb(L: float, a: float, b: float) -> np.ndarray:
    return cv2.cvtColor(np.array([[[L, 128 + a, 128 + b]]], np.uint8), cv2.COLOR_LAB2RGB)[0, 0]


def test_neutralise_sky_keeps_muted_brown_against_olive_leaves():
    photo = np.full((80, 80, 3), _lab_rgb(135, -13, 12), np.uint8)  # dull olive leaves
    photo[30:50, 30:40] = _lab_rgb(130, 2, 12)  # robin's muted brown back
    photo[30:50, 40:50] = _lab_rgb(135, -10, 11)  # leaf colour leaked into the outline
    drawn = np.full((80, 80, 3), _lab_rgb(150, 8, 18), np.uint8)
    mask = np.zeros((80, 80), np.float32)
    mask[30:50, 30:50] = 1
    out = neutralise_sky_colour(drawn, photo, mask)
    assert np.hypot(*_ab(out)[40, 33]) > 15  # brown kept
    assert np.hypot(*_ab(out)[40, 47]) < 2  # leaked leaf colour greyed


def test_crispen_darkens_graphite_outside_the_bird_only():
    rgb = np.full((60, 60, 3), 255, np.uint8)
    rgb[5:8, :] = 200  # faint graphite line in the surroundings
    rgb[25:35, 25:35] = (120, 90, 60)  # bird
    mask = np.zeros((60, 60), np.float32)
    mask[20:40, 20:40] = 1
    out = crispen_pencil(rgb, mask)
    assert out[6, 50, 0] < 185  # line darker
    assert (out[50, 50] == 255).all()  # paper stays white
    assert np.abs(out[30, 30].astype(int) - rgb[30, 30]).max() <= 3  # flat bird colour unchanged
    gate = cv2.dilate(mask, np.ones((11, 11), np.uint8))
    verify_output_consistency(enforce_neutral_outside_bird(out, gate), gate, 60, 60)  # passes the paper gate


def test_rope_on_cpu_matches_rope():
    import torch

    pos = torch.arange(8, dtype=torch.float32).unsqueeze(0)
    assert torch.allclose(rope_on_cpu(pos, 8, 10000), rope(pos, 8, 10000))


def test_species_from_filename():
    assert species_from_filename(Path("BirdGreatTit.jpg")) == "great tit"
    assert species_from_filename(Path("great-tit.jpg")) == "great tit"
    assert species_from_filename(Path("BirdLongTailedTit.card.jpg")) == "long tailed tit"
