"""Build an aligned copy of the dataset: warp each Grok target so its bird sits on the photo bird, drop pairs that still disagree.

Usage: realign.py [DATASET_DIR] [OUT_DIR] [MIN_IOU]"""
import sys, json, shutil
from pathlib import Path
CODE = Path(__file__).resolve().parent
DS = Path(sys.argv[1]) if len(sys.argv) > 1 else CODE.parent.parent / ".cache/bird-draw/dataset"
OUT = Path(sys.argv[2]) if len(sys.argv) > 2 else DS.parent / "dataset-aligned"
sys.path.insert(0, str(CODE))
import numpy as np, cv2
from PIL import Image
from masks import segment_bird, select_device
MIN_IOU = float(sys.argv[3]) if len(sys.argv) > 3 else 0.6
(OUT / "pairs").mkdir(parents=True, exist_ok=True)
man = json.loads((DS / "manifest.json").read_text())
iou = lambda a, b: float((a & b).sum() / max(1, (a | b).sum()))
kept, report = [], {}
for e in man["kept"]:
    for k in ("photo", "mask", "focus"):
        if e.get(k): shutil.copy(DS / e[k], OUT / e[k])
    if e["split"] != "train":
        shutil.copy(DS / e["target"], OUT / e["target"]); kept.append(e); continue
    if not e.get("aligned_pair", True):
        report[e["file"]] = "dropped: no matching photo"; continue
    t = np.array(Image.open(DS / e["target"]).convert("RGB"))
    pm = np.array(Image.open(DS / e["mask"]).convert("L")) >= 128
    tm = segment_bird(t, device=select_device()) >= 0.5
    i0 = iou(pm, tm)
    py, px = np.nonzero(pm); ty, tx = np.nonzero(tm)
    if len(tx) < 50 or len(px) < 50:
        report[e["file"]] = f"dropped: empty mask"; continue
    s = np.sqrt(len(px) / len(tx))
    M = np.float32([[s, 0, px.mean() - s * tx.mean()], [0, s, py.mean() - s * ty.mean()]])
    h, w = pm.shape
    tw = cv2.warpAffine(t, M, (w, h), flags=cv2.INTER_LANCZOS4, borderValue=(255, 255, 255))
    mw = cv2.warpAffine(tm.astype(np.uint8), M, (w, h), flags=cv2.INTER_NEAREST) > 0
    i1 = iou(pm, mw)
    use_warp = i1 > i0 + 0.02
    best = i1 if use_warp else i0
    report[e["file"]] = f"iou {i0:.2f} -> {i1:.2f} ({'warped' if use_warp else 'as is'})"
    if best < MIN_IOU:
        report[e["file"]] += " dropped"; continue
    Image.fromarray(tw if use_warp else t).save(OUT / e["target"])
    kept.append(e)
    print(e["file"], report[e["file"]], flush=True)
man["kept"] = kept
man["train_count"] = sum(x["split"] == "train" for x in kept)
(OUT / "manifest.json").write_text(json.dumps(man, indent=1))
(OUT / "realign-report.json").write_text(json.dumps(report, indent=1))
print("kept train", man["train_count"])
