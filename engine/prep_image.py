#!/usr/bin/env python3
"""Remove the background from one uploaded photo (used right after upload).

Usage: python prep_image.py <input> <output.png>
Prints one JSON line: {"ok": true, "method": "rembg-u2net"|"corner-threshold", ...}
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
os.environ.setdefault("U2NET_HOME", os.path.join(HERE, "weights"))
os.environ.setdefault("OMP_NUM_THREADS", str(os.cpu_count() or 2))

import numpy as np  # noqa: E402
from PIL import Image, ImageOps  # noqa: E402

MAX_SIDE = 1600


def corner_threshold_remove(img_rgb):
    """Fallback: remove the background colour sampled from the image corners."""
    arr = np.asarray(img_rgb).astype(np.float32)
    h, w, _ = arr.shape
    k = max(4, min(h, w) // 40)
    corners = np.concatenate(
        [
            arr[:k, :k].reshape(-1, 3),
            arr[:k, -k:].reshape(-1, 3),
            arr[-k:, :k].reshape(-1, 3),
            arr[-k:, -k:].reshape(-1, 3),
        ]
    )
    bg = np.median(corners, axis=0)
    dist = np.sqrt(((arr - bg) ** 2).sum(axis=2))
    tol = float(np.percentile(dist, 35))
    lo = max(14.0, min(tol * 0.6, 34.0))
    hi = lo + 34.0
    alpha = np.clip((dist - lo) / (hi - lo), 0.0, 1.0)
    rgba = np.dstack([arr, alpha * 255.0]).astype(np.uint8)
    return Image.fromarray(rgba, "RGBA")


def remove_background(img_rgb):
    """Try rembg (U2Net). Returns (RGBA image, method name)."""
    try:
        import rembg  # type: ignore

        session = rembg.new_session("u2net")
        out = rembg.remove(img_rgb, session=session, post_process_mask=True)
        out = out.convert("RGBA")
        alpha = np.asarray(out)[..., 3]
        if (alpha > 128).mean() < 0.01:
            raise RuntimeError("background removal produced an empty foreground")
        return out, "rembg-u2net"
    except Exception as exc:  # noqa: BLE001
        sys.stderr.write("rembg failed (%s); using corner-threshold removal\n" % exc)
        return corner_threshold_remove(img_rgb), "corner-threshold"


def main():
    if len(sys.argv) < 3:
        print(json.dumps({"ok": False, "error": "usage: prep_image.py <input> <output.png>"}))
        return 2
    src, dst = sys.argv[1], sys.argv[2]
    img = ImageOps.exif_transpose(Image.open(src)).convert("RGB")
    if max(img.size) > MAX_SIDE:
        img.thumbnail((MAX_SIDE, MAX_SIDE), Image.LANCZOS)
    rgba, method = remove_background(img)
    os.makedirs(os.path.dirname(os.path.abspath(dst)), exist_ok=True)
    rgba.save(dst, "PNG")
    alpha = np.asarray(rgba)[..., 3]
    coverage = float((alpha > 128).mean())
    print(
        json.dumps(
            {
                "ok": True,
                "method": method,
                "width": rgba.size[0],
                "height": rgba.size[1],
                "foreground_coverage": round(coverage, 4),
            }
        )
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
