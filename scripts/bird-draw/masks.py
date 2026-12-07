from __future__ import annotations

from pathlib import Path
import sys
import cv2
import numpy as np
from PIL import Image

MODEL_CACHE_DIR = Path.home() / ".cache" / "bird-draw" / "models"
BIRD_COCO_CLASS = 14

_yolo_model = None
_sam_model = None


def _get_models():
    global _yolo_model, _sam_model
    if _yolo_model is None or _sam_model is None:
        from ultralytics import SAM, YOLO

        MODEL_CACHE_DIR.mkdir(parents=True, exist_ok=True)
        # yolo11x with test-time augmentation: yolo11n missed twig-occluded birds (middle spotted woodpecker) and picked lichen.
        _yolo_model = YOLO(str(MODEL_CACHE_DIR / "yolo11x.pt"))
        _sam_model = SAM(str(MODEL_CACHE_DIR / "sam2.1_t.pt"))
    return _yolo_model, _sam_model


def select_device() -> str:
    import torch

    if torch.backends.mps.is_available():
        return "mps"
    if torch.cuda.is_available():
        return "cuda"
    return "cpu"


def segment_bird(rgb: np.ndarray, device: str | None = None) -> np.ndarray:
    """Return a float32 mask in [0, 1] of shape (H, W) for the bird(s) in rgb."""
    h, w = rgb.shape[:2]
    dev = device or select_device()
    yolo, sam = _get_models()
    bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)

    det = yolo.predict(bgr, classes=[BIRD_COCO_CLASS], conf=0.12, device=dev, verbose=False, augment=True)[0]
    if det.boxes is not None and len(det.boxes) > 0:
        confs = det.boxes.conf.cpu().numpy()
        xyxy = det.boxes.xyxy.cpu().numpy()
        best_idx = int(confs.argmax())
        keep_idx = [i for i in range(len(confs)) if i == best_idx or confs[i] >= 0.45]
        boxes = xyxy[keep_idx]
    else:
        boxes = np.empty((0, 4))

    # shortcut: when YOLO misses class 14, take its strongest detection of any class, else the frame centre.
    if len(boxes) == 0:
        print("segment_bird: no bird detected; using the strongest detection or the frame centre", file=sys.stderr)
        any_det = yolo.predict(bgr, conf=0.15, device=dev, verbose=False, augment=True)[0]
        if any_det.boxes is not None and len(any_det.boxes) > 0:
            best = int(any_det.boxes.conf.argmax().item())
            boxes = any_det.boxes.xyxy[best : best + 1].cpu().numpy()
        else:
            boxes = np.array([[w * 0.18, h * 0.18, w * 0.82, h * 0.82]], dtype=np.float32)

    sam_res = sam.predict(bgr, bboxes=boxes.tolist(), device=dev, verbose=False)[0]
    if sam_res.masks is None or sam_res.masks.data is None or len(sam_res.masks.data) == 0:
        print("segment_bird: SAM returned no mask; using the detection box", file=sys.stderr)
        mask = np.zeros((h, w), dtype=np.float32)
        for x0, y0, x1, y1 in boxes.astype(int):
            mask[max(0, y0) : min(h, y1), max(0, x0) : min(w, x1)] = 1.0
        return mask

    combined = sam_res.masks.data.max(dim=0).values.float().cpu().numpy()
    if combined.shape != (h, w):
        combined = cv2.resize(combined, (w, h), interpolation=cv2.INTER_LINEAR)

    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    binary = (combined >= 0.5).astype(np.uint8)
    binary = cv2.morphologyEx(binary, cv2.MORPH_CLOSE, kernel)

    # Recover thin (<18 px wide) warm red/orange legs/feet (e.g. Redshank, Kingfisher, Stork)
    # in the vertical leg corridor beneath the bird, even when a grass blade/flower crosses the leg.
    ys_b, xs_b = np.where(binary > 0)
    if len(ys_b) > 0:
        bx0, bx1 = int(xs_b.min()), int(xs_b.max())
        by0, by1 = int(ys_b.min()), int(ys_b.max())
        bw, bh = max(16, bx1 - bx0), max(16, by1 - by0)
        bird_mid_y = int(0.45 * by0 + 0.55 * by1)

        hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
        hue, sat, val = hsv[..., 0], hsv[..., 1], hsv[..., 2]
        warm_vivid = ((hue <= 16) | (hue >= 170)) & (sat >= 135) & (val >= 120)
        thin_k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (23, 23))
        warm_u8 = warm_vivid.astype(np.uint8)
        thin_warm = (warm_u8 - cv2.morphologyEx(warm_u8, cv2.MORPH_OPEN, thin_k)) > 0

        corridor = np.zeros_like(thin_warm)
        cx0 = max(0, bx0 - int(0.15 * bw))
        cx1 = min(w, bx1 + int(0.15 * bw))
        cy1 = min(h, by1 + int(0.85 * bh))
        corridor[bird_mid_y:cy1, cx0:cx1] = True

        # Guard against warm-coloured backgrounds (e.g. red clay court or autumn leaves filling the frame)
        bg_sample = (~corridor) & (binary == 0)
        bg_warm_rate = float(thin_warm[bg_sample].mean()) if np.any(bg_sample) else 0.0
        if bg_warm_rate < 0.025:
            leg_px = thin_warm & corridor
            if int(leg_px.sum()) >= 16:
                leg_dil = cv2.morphologyEx(
                    leg_px.astype(np.uint8),
                    cv2.MORPH_CLOSE,
                    cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)),
                )
                binary = np.maximum(binary, leg_dil)

    return binary.astype(np.float32)


def feather_bird_mask(bird_mask: np.ndarray, sigma: float = 1.2) -> np.ndarray:
    alpha = cv2.GaussianBlur(bird_mask.astype(np.float32), (0, 0), sigmaX=sigma, sigmaY=sigma)
    alpha = np.where(alpha < 0.02, 0.0, np.where(alpha > 0.98, 1.0, alpha))
    return alpha.astype(np.float32)


def lock_bird_plumage_chrominance(
    drawn_rgb: np.ndarray,
    photo_rgb: np.ndarray,
    bird_mask: np.ndarray,
    photo_chroma_weight: float = 0.48,
) -> np.ndarray:
    """
    Keep 100% of the drawn pencil luminance strokes and paper tooth, nudging bird (a*, b*)
    chrominance gently where the drawn hue drifted from the real bird (and zeroing chroma on black/white patches)
    without smearing smooth photographic colour fills over pencil strokes.
    """
    drawn_lab = cv2.cvtColor(drawn_rgb, cv2.COLOR_RGB2LAB).astype(np.float32)
    smooth_photo = cv2.bilateralFilter(
        cv2.cvtColor(photo_rgb, cv2.COLOR_RGB2BGR), d=7, sigmaColor=30, sigmaSpace=7
    )
    photo_lab = cv2.cvtColor(cv2.cvtColor(smooth_photo, cv2.COLOR_BGR2RGB), cv2.COLOR_RGB2LAB).astype(np.float32)

    pa = photo_lab[..., 1] - 128.0
    pb = photo_lab[..., 2] - 128.0
    da = drawn_lab[..., 1] - 128.0
    db = drawn_lab[..., 2] - 128.0

    photo_chroma = np.hypot(pa, pb)

    # Where drawn pixel is bright white paper tooth inside feathers (L* > 238 in 0..255), keep paper white!
    paper_tooth = np.clip((drawn_lab[..., 0] - 232.0) / 18.0, 0.0, 1.0)
    # Where real bird is black/white/grey (photo_chroma < 13), suppress hallucinated colour
    achromatic = np.clip((13.0 - photo_chroma) / 10.0, 0.0, 1.0)

    # Measure LAB (a*, b*) disagreement directly so green-vs-orange flips (which share +b* yellow) trigger full correction
    ab_diff = np.hypot(pa - da, pb - db)
    hue_mismatch = np.clip((ab_diff - 9.0) / 18.0, 0.0, 1.0) * (photo_chroma >= 10.0)
    w_photo = np.clip(photo_chroma_weight + 0.46 * hue_mismatch + 0.50 * achromatic, 0.0, 0.96)

    target_a = pa * (1.0 - paper_tooth)
    target_b = pb * (1.0 - paper_tooth)
    merged_a = 128.0 + (w_photo * target_a + (1.0 - w_photo) * da)
    merged_b = 128.0 + (w_photo * target_b + (1.0 - w_photo) * db)

    alpha = feather_bird_mask(bird_mask, sigma=1.2)
    out_lab = drawn_lab.copy()
    out_lab[..., 1] = np.clip(alpha * merged_a + (1.0 - alpha) * drawn_lab[..., 1], 0.0, 255.0)
    out_lab[..., 2] = np.clip(alpha * merged_b + (1.0 - alpha) * drawn_lab[..., 2], 0.0, 255.0)
    return cv2.cvtColor(out_lab.round().astype(np.uint8), cv2.COLOR_LAB2RGB)


def enforce_neutral_outside_bird(rgb: np.ndarray, bird_mask: np.ndarray) -> np.ndarray:
    """Force exact R = G = B outside the feathered bird mask while keeping bird colour."""
    alpha = feather_bird_mask(bird_mask)[..., None]
    rgb_f = rgb.astype(np.float32)
    lum = np.round(0.299 * rgb_f[..., 0] + 0.587 * rgb_f[..., 1] + 0.114 * rgb_f[..., 2])[..., None]
    blended = np.round(alpha * rgb_f + (1.0 - alpha) * lum)
    out = np.clip(blended, 0, 255).astype(np.uint8)
    outside = alpha[..., 0] == 0.0
    gray_u8 = np.clip(lum[..., 0], 0, 255).astype(np.uint8)
    out[outside, 0] = gray_u8[outside]
    out[outside, 1] = gray_u8[outside]
    out[outside, 2] = gray_u8[outside]
    return out


def compute_bird_crop(
    width: int,
    height: int,
    bird_mask: np.ndarray,
    target_w: int,
    target_h: int,
) -> tuple[int, int, int, int]:
    """Return (x0, y0, x1, y1) crop matching target_w:target_h that keeps the whole bird inside."""
    ys, xs = np.where(bird_mask >= 0.5)
    if len(xs) == 0:
        raise ValueError("No bird pixels found in mask")

    bx0, bx1 = int(xs.min()), int(xs.max()) + 1
    by0, by1 = int(ys.min()), int(ys.max()) + 1

    target_aspect = target_w / float(target_h)
    src_aspect = width / float(height)
    if abs(src_aspect - target_aspect) > 0.01:
        # 1 px margin: a SAM mask that reaches within a pixel of the edge is cut off by the frame.
        if bx0 <= 1 or by0 <= 1 or bx1 >= width - 1 or by1 >= height - 1:
            raise ValueError(
                f"Source photo clips bird at frame edge ({bx0},{by0})-({bx1},{by1}) in {width}x{height}"
            )

    if src_aspect >= target_aspect:
        crop_h = height
        crop_w = int(round(crop_h * target_aspect))
    else:
        crop_w = width
        crop_h = int(round(crop_w / target_aspect))

    if (bx1 - bx0) > crop_w or (by1 - by0) > crop_h:
        raise ValueError(
            f"Bird bbox ({bx1 - bx0}x{by1 - by0}) does not fit in {target_w}:{target_h} crop ({crop_w}x{crop_h})"
        )

    cx = 0.5 * (bx0 + bx1)
    cy = 0.5 * (by0 + by1)
    x0 = max(0, min(width - crop_w, int(round(cx - crop_w / 2.0))))
    y0 = max(0, min(height - crop_h, int(round(cy - crop_h / 2.0))))
    if bx0 < x0:
        x0 = max(0, bx0)
    elif bx1 > x0 + crop_w:
        x0 = min(width - crop_w, bx1 - crop_w)
    if by0 < y0:
        y0 = max(0, by0)
    elif by1 > y0 + crop_h:
        y0 = min(height - crop_h, by1 - crop_h)

    return x0, y0, x0 + crop_w, y0 + crop_h


def load_rgb_and_icc(path: Path) -> tuple[np.ndarray, bytes | None]:
    with Image.open(path) as im:
        from PIL import ImageOps

        im = ImageOps.exif_transpose(im)
        icc = im.info.get("icc_profile")
        rgb = np.array(im.convert("RGB"), dtype=np.uint8)
    return rgb, icc


def save_jpeg_with_icc(
    rgb: np.ndarray,
    out_path: Path,
    icc_profile: bytes | None,
    quality: int = 85,
) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    im = Image.fromarray(rgb, mode="RGB")
    save_kwargs: dict[str, object] = {"format": "JPEG", "quality": quality, "optimize": True}
    if icc_profile:
        save_kwargs["icc_profile"] = icc_profile
    im.save(out_path, **save_kwargs)


def verify_output_consistency(
    rgb: np.ndarray,
    bird_mask: np.ndarray,
    expected_w: int,
    expected_h: int,
) -> dict[str, float]:
    """Assert structural and colour invariants; return summary metrics."""
    if rgb.ndim != 3 or rgb.shape[2] != 3:
        raise AssertionError(f"Expected 3-channel RGB array, got shape {rgb.shape}")
    h, w, _ = rgb.shape
    if (w, h) != (expected_w, expected_h):
        raise AssertionError(f"Expected {expected_w}x{expected_h}, got {w}x{h}")

    alpha = feather_bird_mask(bird_mask)
    outside = alpha == 0.0
    if np.any(outside):
        b_minus_r = np.abs(rgb[outside, 2].astype(np.int16) - rgb[outside, 0].astype(np.int16))
        g_minus_r = np.abs(rgb[outside, 1].astype(np.int16) - rgb[outside, 0].astype(np.int16))
        max_color_drift = float(max(b_minus_r.max(), g_minus_r.max()))
        if max_color_drift > 0.0:
            raise AssertionError(f"Background is not strictly neutral grey: max drift = {max_color_drift}")
    else:
        max_color_drift = 0.0

    corner_mask = np.zeros((h, w), dtype=bool)
    corner_mask[:16, :16] = True
    corner_mask[:16, -16:] = True
    valid_corners = corner_mask & outside
    corner_mean = float(rgb[valid_corners].mean()) if np.any(valid_corners) else 255.0

    return {
        "max_bg_color_drift": max_color_drift,
        "corner_paper_mean": corner_mean,
    }
