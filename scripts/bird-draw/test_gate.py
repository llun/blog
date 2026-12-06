from __future__ import annotations

from pathlib import Path
import numpy as np
from PIL import Image, ImageCms
import pytest

from masks import (
    compute_bird_crop,
    compute_focus_map,
    enforce_neutral_outside_bird,
    level_white_paper,
    load_rgb_and_icc,
    lock_bird_plumage_chrominance,
    save_jpeg_with_icc,
    verify_output_consistency,
)
from model import expand_unet_conv_in_to_8ch
from train import _compute_line_weight_map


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


def test_level_white_paper_clamps_haze_without_clipping_midtone_graphite():
    h, w = 64, 64
    rgb = np.full((h, w, 3), 246, dtype=np.uint8)
    rgb[20:25, :] = 150
    bird_mask = np.zeros((h, w), dtype=np.float32)
    bird_mask[40:56, 40:56] = 1.0
    rgb[44:52, 44:52] = 245

    out = level_white_paper(rgb, bird_mask, anchor=210, white_point=242)

    assert tuple(out[2, 2].tolist()) == (255, 255, 255)
    assert tuple(out[22, 10].tolist()) == (150, 150, 150)
    assert int(out[48, 48, 0]) == 245


def test_compute_bird_crop_centres_and_rejects_clipped_bird():
    h, w = 1000, 1600
    mask = np.zeros((h, w), dtype=np.float32)
    mask[300:700, 900:1300] = 1.0

    x0, y0, x1, y1 = compute_bird_crop(w, h, mask, 512, 512)
    assert (x1 - x0) == (y1 - y0)
    assert x0 <= 900 and x1 >= 1300
    assert y0 <= 300 and y1 >= 700

    cx0, cy0, cx1, cy1 = compute_bird_crop(w, h, mask, 1200, 630)
    assert abs(((cx1 - cx0) / (cy1 - cy0)) - (1200 / 630)) < 0.01
    assert cx0 <= 900 and cx1 >= 1300

    clipped = np.zeros((h, w), dtype=np.float32)
    clipped[0:400, 500:900] = 1.0
    with pytest.raises(ValueError, match="clips bird"):
        compute_bird_crop(w, h, clipped, 512, 512)


def test_icc_profile_roundtrip_and_focus_map(tmp_path: Path):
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

    focus = compute_focus_map(loaded_rgb)
    assert focus[32, 16] > 0.4
    assert focus[32, 54] < 0.05


def test_8ch_conv_expansion_and_line_weight_map_prioritizes_pencil_lines():
    import torch
    from diffusers import UNet2DConditionModel

    tiny_unet = UNet2DConditionModel(
        sample_size=32,
        in_channels=4,
        out_channels=4,
        layers_per_block=1,
        block_out_channels=(32, 64),
        down_block_types=("DownBlock2D", "CrossAttnDownBlock2D"),
        up_block_types=("CrossAttnUpBlock2D", "UpBlock2D"),
        cross_attention_dim=32,
    )
    orig_w = tiny_unet.conv_in.weight.detach().clone()
    expand_unet_conv_in_to_8ch(tiny_unet)
    assert tiny_unet.conv_in.in_channels == 8
    assert torch.allclose(tiny_unet.conv_in.weight[:, :4], orig_w)
    assert torch.allclose(tiny_unet.conv_in.weight[:, 4:], orig_w * 0.65)

    # Crisp dark graphite line gets >2x higher loss weight than blank white paper
    canvas = np.full((768, 768, 3), 255, dtype=np.uint8)
    canvas[380:386, 120:640] = 35
    w_map = _compute_line_weight_map(Image.fromarray(canvas))
    assert w_map.shape == (1, 96, 96)
    # line weights are capped near 2x so heavy outlines do not dominate the loss
    assert float(w_map[0, 48, 48]) > 1.9 * float(w_map[0, 5, 5])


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



def test_reflection_band_only_switches_on_for_dark_water():
    from model import reflection_band

    m = np.zeros((64, 64), dtype=np.float32)
    m[10:30, 20:44] = 1.0
    light = np.full((512, 512, 3), 200, dtype=np.uint8)
    assert not reflection_band(m, Image.fromarray(light)).any()
    water = light.copy()
    water[240:480, 160:352] = 10  # dark reflection under the bird
    assert reflection_band(m, Image.fromarray(water)).max() > 0.5
    busy = (water.astype(int) + np.random.default_rng(0).integers(-60, 60, water.shape)).clip(0, 255).astype(np.uint8)
    assert not reflection_band(m, Image.fromarray(busy)).any()  # dark foliage, not water


def test_prepare_bird_masks_keeps_orange_legs_and_shrinks_the_body():
    from draw import prepare_bird_masks

    rgb = np.full((512, 512, 3), [90, 140, 60], dtype=np.uint8)
    mask = np.zeros((512, 512), dtype=np.float32)
    mask[100:300, 150:350] = 1.0
    rgb[300:360, 248:256] = [235, 80, 30]  # leg below the body, outside the mask
    fade_mask, render_mask = prepare_bird_masks(rgb, mask)
    assert fade_mask[330, 252] == 1.0 and render_mask[330, 252] == 1.0
    assert fade_mask[102, 250] == 1.0 and render_mask[102, 250] == 0.0


def test_lighten_bird_turns_black_to_grey_and_leaves_paper():
    from draw import lighten_bird

    rgb = np.full((256, 256, 3), 246, dtype=np.uint8)
    rgb[64:192, 64:192] = 5
    bird = np.zeros((256, 256), dtype=bool)
    bird[64:192, 64:192] = True
    out = lighten_bird(rgb, bird)
    assert out[128, 128].mean() > 40  # black bird is now graphite grey
    assert abs(int(out[5, 5].mean()) - 246) <= 1  # paper untouched
