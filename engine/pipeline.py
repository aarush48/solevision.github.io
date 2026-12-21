#!/usr/bin/env python3
"""SoleVision AI - photo to 3D reconstruction pipeline.

Runs TripoSR (stabilityai/TripoSR, MIT) to reconstruct real geometry from the
uploaded photographs, UV-unwraps the mesh with xatlas, bakes a real texture
atlas from the reconstructed colours, cleans and exports a GLB file and a
rasterised thumbnail of the generated mesh.

Usage:  python pipeline.py --job job.json

job.json:
{
  "job_id": "...", "model_id": "...",
  "views": [{"angle": "front_angled", "path": "...", "bg_path": "...png or null"}],
  "work_dir": "...", "output_dir": "...",
  "options": {"mc_resolution": 256, "target_faces": 80000, "texture_size": 1024, "foreground_ratio": 0.85},
  "meta": {"physical_length_mm": null}
}

Every stdout line is one JSON event:
  {"event":"stage","stage":"validating_images"}
  {"event":"progress","stage":"reconstructing_geometry","progress":0.4,"message":"..."}
  {"event":"image_check","angle":"top","ok":true,"issues":[],"sharpness":123.4}
  {"event":"result","glb":"...","thumbnail":"...","stats":{...}}
  {"event":"error","message":"...","stage":"..."}
"""
import argparse
import json
import os
import sys
import time
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "TripoSR"))

os.environ.setdefault("HF_HOME", os.path.join(HERE, "weights", "hf"))
os.environ.setdefault("U2NET_HOME", os.path.join(HERE, "weights"))
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
os.environ.setdefault("OMP_NUM_THREADS", str(os.cpu_count() or 2))

import numpy as np  # noqa: E402
from PIL import Image, ImageOps  # noqa: E402


def emit(kind, **kw):
    print(json.dumps({"event": kind, **kw}, ensure_ascii=False), flush=True)


class PipelineError(Exception):
    pass


class MultiviewNotPossible(Exception):
    """The photos cannot be used for multi-photo silhouette reconstruction; fall back to TripoSR."""
    pass


def stage(name, progress=0.0, message=""):
    emit("stage", stage=name)
    emit("progress", stage=name, progress=float(progress), message=message)


def prog(name, progress, message=""):
    emit("progress", stage=name, progress=float(progress), message=message)


# --------------------------------------------------------------------------
# Image helpers
# --------------------------------------------------------------------------
def open_rgb(path):
    img = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
    return img


def blur_variance(gray):
    g = gray.astype(np.float32)
    lap = 4 * g[1:-1, 1:-1] - g[:-2, 1:-1] - g[2:, 1:-1] - g[1:-1, :-2] - g[1:-1, 2:]
    return float(lap.var())


def analyse(path):
    """Return (ok, info dict, PIL RGB image or None)."""
    try:
        img = open_rgb(path)
    except Exception as exc:  # noqa: BLE001
        return False, {"issues": ["unreadable"], "error": str(exc)}, None
    w, h = img.size
    small = img.copy()
    small.thumbnail((384, 384), Image.LANCZOS)
    gray = np.asarray(small.convert("L"))
    sharp = round(blur_variance(gray) * 10, 1)
    mean = float(gray.mean())
    std = float(gray.std())
    issues = []
    blocking = []
    if min(w, h) < 640:
        issues.append("low_resolution")
    if min(w, h) < 300:
        blocking.append("too_small")
    if sharp < 28:
        issues.append("blurry")
    if sharp < 6:
        blocking.append("too_blurry")
    if mean < 45:
        issues.append("too_dark")
    if mean > 228:
        issues.append("too_bright")
    if std < 18:
        issues.append("low_contrast")
    return len(blocking) == 0, {
        "width": w,
        "height": h,
        "sharpness": sharp,
        "brightness": round(mean),
        "contrast": round(std, 1),
        "issues": blocking + [i for i in issues if i not in blocking],
    }, img


def corner_threshold_remove(img_rgb):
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
    return Image.fromarray(np.dstack([arr, alpha * 255.0]).astype(np.uint8), "RGBA")


_rembg_session = None


def remove_background(img_rgba_or_rgb, work_dir, angle):
    """Return (RGBA foreground image, method). Uses existing alpha if already removed.

    Background removal runs in a child process (prep_image.py) so the ONNX
    runtime memory is released before the 3D network is loaded.
    """
    if img_rgba_or_rgb.mode == "RGBA":
        alpha = np.asarray(img_rgba_or_rgb)[..., 3]
        if (alpha < 250).any() and (alpha > 128).mean() > 0.01:
            return img_rgba_or_rgb, "precomputed"
    import subprocess

    dst = os.path.join(work_dir, "fg_%s.png" % angle)
    script = os.path.join(HERE, "prep_image.py")
    try:
        res = subprocess.run(
            [sys.executable, script, "<stdin>" if False else os.path.join(work_dir, "in_%s.png" % angle), dst],
            capture_output=True,
            text=True,
            timeout=600,
        )
    except Exception as exc:  # noqa: BLE001
        res = None
        emit("message", text="prep subprocess failed (%s)" % exc)
    if res is not None and res.returncode == 0 and os.path.isfile(dst):
        try:
            info = json.loads(res.stdout.strip().splitlines()[-1])
            return Image.open(dst).convert("RGBA"), info.get("method", "prep_image")
        except Exception:  # noqa: BLE001
            pass
    emit("message", text="Background removal tool failed for %s; using corner-colour removal" % angle)
    return corner_threshold_remove(img_rgba_or_rgb.convert("RGB")), "corner-threshold"


def resize_foreground(image_rgba, ratio):
    """Same framing as TripoSR: crop to the foreground and centre it at `ratio` of the frame."""
    image = np.array(image_rgba.convert("RGBA"))
    alpha = np.where(image[..., 3] > 8)
    if len(alpha[0]) == 0:
        raise PipelineError("Background removal left an empty image")
    y1, y2, x1, x2 = alpha[0].min(), alpha[0].max(), alpha[1].min(), alpha[1].max()
    fg = image[y1 : y2 + 1, x1 : x2 + 1]
    size = max(fg.shape[0], fg.shape[1])
    ph0, pw0 = (size - fg.shape[0]) // 2, (size - fg.shape[1]) // 2
    ph1, pw1 = size - fg.shape[0] - ph0, size - fg.shape[1] - pw0
    new_image = np.pad(fg, ((ph0, ph1), (pw0, pw1), (0, 0)), mode="constant", constant_values=0)
    new_size = max(64, int(new_image.shape[0] / ratio))
    pad = new_size - size
    ph0, pw0 = pad // 2, pad // 2
    ph1, pw1 = pad - ph0, pad - pw0
    new_image = np.pad(new_image, ((ph0, ph1), (pw0, pw1), (0, 0)), mode="constant", constant_values=0)
    return Image.fromarray(new_image, "RGBA")


def make_model_input(fg_rgba, ratio):
    framed = resize_foreground(fg_rgba, ratio).resize((512, 512), Image.LANCZOS)
    arr = np.asarray(framed).astype(np.float32) / 255.0
    rgb = arr[:, :, :3] * arr[:, :, 3:4] + (1.0 - arr[:, :, 3:4]) * 0.5
    return Image.fromarray((rgb * 255.0).astype(np.uint8), "RGB")


def dominant_colour(fg_rgba):
    arr = np.asarray(fg_rgba.convert("RGBA"))
    mask = arr[..., 3] > 128
    if mask.sum() < 50:
        return None
    px = arr[..., :3][mask].astype(np.float32)
    return [int(x) for x in np.median(px, axis=0)]


# --------------------------------------------------------------------------
# Stage 1: validate
# --------------------------------------------------------------------------
CANONICAL_PREFERENCE = ["front_angled", "rear_angled", "top", "front", "back", "left", "right"]


def stage_validate(views):
    stage("validating_images", 0.02, "Checking each uploaded photograph")
    usable = []
    n = max(1, len(views))
    for i, v in enumerate(views):
        ok, info, img = analyse(v["path"])
        v["_img"] = img if ok else None
        emit("image_check", angle=v["angle"], ok=ok, **info)
        if ok:
            usable.append(v)
        prog("validating_images", (i + 1) / n, "Checked %s" % v["angle"].replace("_", " "))
    if not usable:
        raise PipelineError(
            "No usable photograph found. Every uploaded image failed the quality check "
            "(too small, too blurry or unreadable). Retake the photos and try again."
        )
    return usable


# --------------------------------------------------------------------------
# Stage 2: process photographs
# --------------------------------------------------------------------------
def stage_process(usable, work_dir, ratio):
    stage("processing_photographs", 0.02, "Removing backgrounds and preparing model input")
    n = max(1, len(usable))
    colours = []
    methods = []
    for i, v in enumerate(usable):
        fg = None
        if v.get("bg_path") and os.path.isfile(v["bg_path"]):
            try:
                fg = Image.open(v["bg_path"]).convert("RGBA")
            except Exception:  # noqa: BLE001
                fg = None
        if fg is None:
            v["_img"].save(os.path.join(work_dir, "in_%s.png" % v["angle"]))
            fg, method = remove_background(v["_img"], work_dir, v["angle"])
        else:
            method = "rembg-u2net (prepared at upload)"
        methods.append({"angle": v["angle"], "method": method})
        fg.save(os.path.join(work_dir, "fg_%s.png" % v["angle"]))
        c = dominant_colour(fg)
        if c is not None:
            colours.append(c)
        v["_fg"] = fg
        prog("processing_photographs", (i + 1) / n, "Processed %s" % v["angle"].replace("_", " "))

    by_angle = {v["angle"]: v for v in usable}
    canonical = None
    for a in CANONICAL_PREFERENCE:
        if a in by_angle:
            canonical = by_angle[a]
            break
    if canonical is None:
        canonical = usable[0]
    model_input = make_model_input(canonical["_fg"], ratio)
    model_input.save(os.path.join(work_dir, "input.png"))
    avg_colour = [int(x) for x in np.mean(np.array(colours, dtype=np.float32), axis=0)] if colours else None
    return canonical["angle"], model_input, avg_colour, methods


# --------------------------------------------------------------------------
# Stage 3: reconstruct geometry
# --------------------------------------------------------------------------
MULTIVIEW_ANGLES = ("top", "bottom", "front", "back", "left", "right")


def reconstruction_method(usable):
    """Pick the shape method.

    "multiview": multi-photo silhouette reconstruction (visual hull). It needs a plan view
    (top or bottom) for the outline and a side view (left/right for the length profile,
    front/back for the width profile) for the thickness. This is the default for the
    standard checklist photos: it uses several real photos and takes seconds.
    "triposr": single-photo AI reconstruction (TripoSR), used when the photos do not
    cover the plan and side views (for example angled photos only), or when forced with
    SOLEVISION_RECON=triposr.
    """
    forced = os.environ.get("SOLEVISION_RECON", "auto").strip().lower()
    angles = {v["angle"] for v in usable}
    plan = ("top" in angles) or ("bottom" in angles)
    side = any(a in angles for a in ("left", "right", "front", "back"))
    if forced == "triposr":
        return "triposr"
    if forced == "multiview":
        if not (plan and side):
            raise PipelineError(
                "Multi-photo reconstruction needs a top or bottom photo and at least one side photo (left, right, front or back)."
            )
        return "multiview"
    return "multiview" if (plan and side) else "triposr"


def silhouette_from_fg(fg):
    """Binary outline of one prepared photo: largest blob, holes filled, cropped to its box,
    longest side horizontal. Returns (mask, rgb) or None when the photo has no usable blob."""
    arr = np.asarray(fg.convert("RGBA"))
    mask = arr[..., 3] > 128
    try:
        from scipy import ndimage

        lab, n = ndimage.label(mask)
        if n > 1:
            sizes = ndimage.sum(mask, lab, range(1, n + 1))
            mask = lab == (1 + int(np.argmax(sizes)))
        mask = ndimage.binary_fill_holes(mask)
    except Exception:  # noqa: BLE001
        pass
    ys, xs = np.nonzero(mask)
    if len(ys) == 0:
        return None
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    mask = mask[y0:y1, x0:x1]
    rgb = np.ascontiguousarray(arr[y0:y1, x0:x1, :3])
    if mask.shape[0] < 8 or mask.shape[1] < 8 or float(mask.mean()) < 0.01:
        return None
    if mask.shape[0] > mask.shape[1]:
        mask = np.ascontiguousarray(mask.T)
        rgb = np.ascontiguousarray(rgb.transpose(1, 0, 2))
    return mask, rgb


def sample_mask(mask, u, v):
    h, w = mask.shape
    c = np.clip((u * (w - 1)).round().astype(int), 0, w - 1)
    r = np.clip((v * (h - 1)).round().astype(int), 0, h - 1)
    return mask[r, c]


def sample_rgb(rgb, u, v):
    h, w, _ = rgb.shape
    c = np.clip((u * (w - 1)).round().astype(int), 0, w - 1)
    r = np.clip((v * (h - 1)).round().astype(int), 0, h - 1)
    return rgb[r, c]


def stage_reconstruct_multiview(usable, work_dir, opts):
    """Multi-photo silhouette reconstruction (visual hull).

    A voxel is kept only when it falls inside the real outline of every orthogonal photo:
    the plan view (top/bottom) gives the outline, the left/right view gives the thickness
    along the length, the front/back view gives the thickness across the width. The
    surface is extracted with marching cubes and simplified. No AI guess is involved.
    """
    from scipy import ndimage

    stage("reconstructing_geometry", 0.08, "Reading the outlines from %d photos" % len(usable))
    masks = {}
    rgbs = {}
    for v in usable:
        a = v["angle"]
        if a not in MULTIVIEW_ANGLES or v.get("_fg") is None:
            continue
        res = silhouette_from_fg(v["_fg"])
        if res is not None:
            masks[a], rgbs[a] = res
    plan_key = "top" if "top" in masks else ("bottom" if "bottom" in masks else None)
    xprof_key = "left" if "left" in masks else ("right" if "right" in masks else None)
    zprof_key = "front" if "front" in masks else ("back" if "back" in masks else None)
    if plan_key is None or (xprof_key is None and zprof_key is None):
        raise MultiviewNotPossible("the outlines of the top/bottom and side photos could not be read")

    W = float(masks[plan_key].shape[0]) / float(masks[plan_key].shape[1])  # width / length
    heights = []
    if xprof_key is not None:
        heights.append(float(masks[xprof_key].shape[0]) / float(masks[xprof_key].shape[1]))
    if zprof_key is not None:
        heights.append(float(masks[zprof_key].shape[0]) / float(masks[zprof_key].shape[1]) * W)
    H = float(np.median(heights))
    if not (0.02 <= W <= 2.5) or not (0.004 <= H <= 2.5):
        raise MultiviewNotPossible("the photo outlines give impossible proportions (width %.2f, height %.3f of length)" % (W, H))

    nx = 160
    nz = max(24, int(round(W * nx)))
    ny = max(14, int(round(H * nx)))
    xs = (np.arange(nx) + 0.5) / nx
    zs = (np.arange(nz) + 0.5) / nz
    ys = (np.arange(ny) + 0.5) / ny
    X, Z, Y = np.meshgrid(xs, zs, ys, indexing="ij")

    used = []
    occ = sample_mask(masks[plan_key], X, Z)
    used.append(plan_key)
    if xprof_key is not None:
        occ &= sample_mask(masks[xprof_key], X, 1.0 - Y)
        used.append(xprof_key)
    if zprof_key is not None:
        occ &= sample_mask(masks[zprof_key], Z, 1.0 - Y)
        used.append(zprof_key)
    emit("message", text="Multi-photo shape from: %s (length 1.000, width %.3f, thickness %.3f)" % (", ".join(used), W, H))
    if int(occ.sum()) < 50:
        raise MultiviewNotPossible("the photo outlines do not overlap")
    prog("reconstructing_geometry", 0.42, "Building the 3D shape from %d photo outlines" % len(used))

    import mcubes
    import trimesh

    vol = ndimage.gaussian_filter(occ.astype(np.float32), sigma=0.9)
    vol = np.pad(vol, 1, mode="constant")
    mverts, mfaces = mcubes.marching_cubes(vol, 0.5)
    idx = mverts - 1.0
    px = idx[:, 0] / nx - 0.5
    pz = idx[:, 1] / nz * W - W / 2.0
    py = idx[:, 2] / ny * H - H / 2.0
    V = np.stack([px, py, pz], axis=1).astype(np.float32)  # Y is up
    mesh = trimesh.Trimesh(vertices=V, faces=np.asarray(mfaces, dtype=np.int64), process=False)
    mesh.fix_normals(multibody=False)
    raw_faces = int(len(mesh.faces))
    if raw_faces == 0:
        raise MultiviewNotPossible("no surface was found")

    target_faces = int(opts.get("target_faces", 80000))
    if target_faces > 0 and raw_faces > target_faces:
        try:
            import fast_simplification

            reduction = 1.0 - float(target_faces) / float(raw_faces)
            nv, nf = fast_simplification.simplify(
                np.ascontiguousarray(mesh.vertices, dtype=np.float32),
                np.ascontiguousarray(mesh.faces.astype(np.int32)),
                target_reduction=reduction,
                agg=5,
            )
            m2 = trimesh.Trimesh(vertices=np.asarray(nv, dtype=np.float32), faces=np.asarray(nf, dtype=np.int64), process=False)
            m2.fix_normals(multibody=False)
            if len(m2.faces) > 0:
                mesh = m2
        except Exception as exc:  # noqa: BLE001
            emit("message", text="Simplification skipped (%s)" % exc)
    mesh.remove_unreferenced_vertices()
    final_faces = int(len(mesh.faces))
    emit(
        "message",
        text="Multi-photo mesh on cpu: %d faces before cleanup, %d after simplification/cleanup" % (raw_faces, final_faces),
    )
    prog("reconstructing_geometry", 0.85, "Shape extracted: %d triangles from %d photos" % (final_faces, len(used)))
    return {
        "device": "cpu",
        "mesh": mesh,
        "raw_faces": raw_faces,
        "faces": final_faces,
        "verts": int(len(mesh.vertices)),
        "masks": masks,
        "rgbs": rgbs,
        "W": W,
        "H": H,
        "shape_views": used,
    }


def stage_textures_multiview(mesh, rec, opts):
    """Project the real photo colours onto the silhouette shape (vertex colours).

    glTF stores COLOR_0 in linear space, so the sRGB photo colours are converted to
    linear before they are written. Viewers then show the real photo colours.
    """
    stage("generating_textures", 0.05, "Projecting photo colours onto the model")
    W, H, rgbs = float(rec["W"]), float(rec["H"]), rec["rgbs"]
    V = np.asarray(mesh.vertices, dtype=np.float32)
    normals = np.asarray(mesh.vertex_normals, dtype=np.float32)
    xn = np.clip(V[:, 0] + 0.5, 0.0, 1.0)
    zn = np.clip((V[:, 2] + W / 2.0) / W, 0.0, 1.0)
    yn = np.clip((V[:, 1] + H / 2.0) / H, 0.0, 1.0)
    nyv, nxv, nzv = normals[:, 1], normals[:, 0], normals[:, 2]
    up = nyv > 0.35
    down = nyv < -0.35
    mid = ~(up | down)
    side_z = mid & (np.abs(nzv) >= np.abs(nxv))
    side_x = mid & ~side_z

    top_key = "top" if "top" in rgbs else ("bottom" if "bottom" in rgbs else None)
    bottom_key = "bottom" if "bottom" in rgbs else top_key
    zside_key = "left" if "left" in rgbs else ("right" if "right" in rgbs else None)
    xside_key = "front" if "front" in rgbs else ("back" if "back" in rgbs else None)
    fallback = top_key or bottom_key or zside_key or xside_key

    cols = np.zeros((len(V), 3), dtype=np.float32)
    done = np.zeros(len(V), dtype=bool)
    if top_key is not None:
        cols[up] = sample_rgb(rgbs[top_key], xn[up], zn[up])
        done[up] = True
    if bottom_key is not None:
        cols[down] = sample_rgb(rgbs[bottom_key], xn[down], zn[down])
        done[down] = True
    if zside_key is not None:
        cols[side_z] = sample_rgb(rgbs[zside_key], xn[side_z], 1.0 - yn[side_z])
        done[side_z] = True
    if xside_key is not None:
        cols[side_x] = sample_rgb(rgbs[xside_key], zn[side_x], 1.0 - yn[side_x])
        done[side_x] = True
    missing = ~done
    if missing.any() and fallback is not None:
        # sides without a matching photo view: use the median colour of the plan photo
        cols[missing] = np.median(rgbs[fallback].reshape(-1, 3), axis=0)
    prog("generating_textures", 0.6, "Colours from photos attached to the model")
    cols = np.clip(cols, 0, 255).astype(np.uint8)
    # sRGB -> linear (glTF COLOR_0 is linear)
    srgb = cols.astype(np.float32) / 255.0
    lin = np.where(srgb <= 0.04045, srgb / 12.92, ((srgb + 0.055) / 1.055) ** 2.4)
    cols_lin = np.clip(lin * 255.0 + 0.5, 0, 255).astype(np.uint8)
    mesh.visual.vertex_colors = np.hstack([cols_lin, np.full((len(cols_lin), 1), 255, dtype=np.uint8)])
    sources = [k for k in (top_key, bottom_key, zside_key, xside_key) if k is not None]
    emit("message", text="Photo colours projected from: %s (vertex colours, no texture atlas)" % ", ".join(sources))
    tex_info = {
        "texture_res": 0,
        "uv_coverage": 0.0,
        "colour_mode": "vertex",
        "colour_sources": sorted(set(sources)),
        "preview_colours": cols,  # sRGB colours for the thumbnail
    }
    return mesh, tex_info, None


def select_device():
    import torch

    forced = os.environ.get("SOLEVISION_DEVICE", "").strip()
    if forced:
        return forced
    if torch.cuda.is_available():
        return "cuda"
    mps = getattr(torch.backends, "mps", None)
    if mps is not None and mps.is_available():
        return "mps"
    return "cpu"


def keep_largest_component(mesh):
    import trimesh

    try:
        parts = mesh.split(only_watertight=False)
    except Exception:  # noqa: BLE001
        return mesh
    if not parts or len(parts) == 1:
        return mesh
    parts = sorted(parts, key=lambda m: len(m.faces), reverse=True)
    return parts[0]


def ensure_bf16_weights(weight_path):
    dst = os.path.join(HERE, "weights", "triposr_bf16.safetensors")
    if os.path.isfile(dst) and os.path.getmtime(dst) >= os.path.getmtime(weight_path) and os.path.getsize(dst) > 100_000_000:
        return dst
    emit("message", text="Converting TripoSR weights to bfloat16 once (low-memory format)")
    import convert_weights

    convert_weights.convert(weight_path, dst, "bfloat16")
    return dst


def cpu_bf16_fast():
    """bfloat16 is only fast on CPUs with AVX512-BF16 or AMX. On older CPUs (AVX2 only)
    PyTorch emulates it in software, which makes TripoSR many times slower than fp32."""
    try:
        with open("/proc/cpuinfo", "r") as fh:
            flags = fh.read()
        return ("avx512_bf16" in flags) or ("amx_bf16" in flags)
    except Exception:  # noqa: BLE001
        return False


def cpu_precision_choice():
    """Pick the CPU weight format: SOLEVISION_PRECISION overrides, SOLEVISION_LOW_MEM=1 forces bf16."""
    forced = os.environ.get("SOLEVISION_PRECISION", "").strip()
    if forced in ("bf16", "fp32"):
        return forced
    if os.environ.get("SOLEVISION_LOW_MEM", "0") == "1":
        return "bf16"
    return "bf16" if cpu_bf16_fast() else "fp32"


def load_tsr_model(model_name, low_mem=True, precision=None):
    """Load TripoSR. Returns (model, precision).

    low_mem=True (CPU / small RAM): the model is built on the `meta` device and the
    weights are assigned in place, so no extra full copy is materialised.
    precision="bf16" streams a one-time bf16 safetensors copy (smallest RAM, fast only
    on CPUs with AVX512-BF16 / AMX); precision="fp32" assigns the original fp32
    checkpoint (fast on any AVX2 CPU). On GPU / Apple Silicon the standard fp32
    loader is used.
    """
    import gc

    import torch
    from huggingface_hub import hf_hub_download
    from omegaconf import OmegaConf
    from tsr.system import TSR

    if os.path.isdir(model_name):
        config_path = os.path.join(model_name, "config.yaml")
        weight_path = os.path.join(model_name, "model.ckpt")
    else:
        config_path = hf_hub_download(repo_id=model_name, filename="config.yaml")
        weight_path = hf_hub_download(repo_id=model_name, filename="model.ckpt")

    if not low_mem:
        return TSR.from_pretrained(model_name, config_name="config.yaml", weight_name="model.ckpt"), "fp32"

    from safetensors.torch import load_file

    if precision is None:
        precision = "bf16"
    cfg = OmegaConf.load(config_path)
    OmegaConf.resolve(cfg)
    with torch.device("meta"):
        model = TSR(cfg)
    if precision == "bf16":
        bf16_path = ensure_bf16_weights(weight_path)
        sd = load_file(bf16_path)
    else:
        try:
            sd = torch.load(weight_path, map_location="cpu", weights_only=True)
        except Exception:  # noqa: BLE001
            sd = torch.load(weight_path, map_location="cpu", weights_only=False)
        if isinstance(sd, dict) and "state_dict" in sd:
            sd = sd["state_dict"]
    missing, unexpected = model.load_state_dict(sd, assign=True, strict=False)
    del sd
    gc.collect()
    fixed = 0
    float_dtype = torch.bfloat16 if precision == "bf16" else torch.float32
    for mod in model.modules():
        for n, p in list(mod._parameters.items()):
            if p is not None and p.is_meta:
                mod._parameters[n] = torch.nn.Parameter(
                    torch.zeros(p.shape, dtype=float_dtype if p.is_floating_point() else p.dtype), requires_grad=False
                )
                fixed += 1
        for n, b in list(mod._buffers.items()):
            if b is not None and b.is_meta:
                # DINO image normalisation constants are not stored in the checkpoint
                full_name = "%s.%s" % (getattr(mod, "_tsr_name", ""), n)
                value = None
                if n == "image_mean":
                    value = torch.tensor([0.485, 0.456, 0.406]).reshape(1, 1, 3, 1, 1)
                elif n == "image_std":
                    value = torch.tensor([0.229, 0.224, 0.225]).reshape(1, 1, 3, 1, 1)
                if value is not None:
                    mod._buffers[n] = value.to(dtype=b.dtype)
                else:
                    mod._buffers[n] = torch.zeros(b.shape, dtype=float_dtype if b.is_floating_point() else b.dtype)
                fixed += 1
    if unexpected:
        emit("message", text="Checkpoint: %d unexpected tensors ignored" % len(unexpected))
    if missing or fixed:
        emit("message", text="Checkpoint: %d missing tensors (%d zero-initialised)" % (len(missing), fixed))
    return model, precision


def stage_reconstruct(model_input, work_dir, opts):
    import gc

    import torch
    import trimesh
    from tsr.utils import to_gradio_3d_orientation

    device = select_device()
    mc_res = int(opts.get("mc_resolution", 256))
    chunk = int(opts.get("chunk_size", 8192))
    target_faces = int(opts.get("target_faces", 80000))
    model_name = os.environ.get("TRIPOSR_MODEL", "stabilityai/TripoSR")
    low_mem = (device == "cpu") or os.environ.get("SOLEVISION_LOW_MEM", "0") == "1"
    if low_mem:
        chunk = min(chunk, 4096)

    cpu_precision = cpu_precision_choice() if device == "cpu" else None
    stage(
        "reconstructing_geometry",
        0.05,
        "Loading TripoSR weights on %s%s"
        % (device, (" (low-memory %s mode)" % cpu_precision) if low_mem else ""),
    )
    model, precision = load_tsr_model(model_name, low_mem=low_mem, precision=cpu_precision)
    model.renderer.set_chunk_size(chunk)
    model.to(device)
    model.eval()
    use_autocast = precision == "bf16" and device == "cpu"
    autocast_ctx = (lambda: torch.autocast("cpu", dtype=torch.bfloat16)) if use_autocast else torch.no_grad

    prog("reconstructing_geometry", 0.28, "Running the image-to-3D network")
    try:
        with torch.no_grad():
            if use_autocast:
                with torch.autocast("cpu", dtype=torch.bfloat16):
                    scene_codes = model([model_input], device=device)
            else:
                scene_codes = model([model_input], device=device)
    except Exception as exc:  # noqa: BLE001
        if device == "mps":
            emit("message", text="MPS inference failed (%s); retrying on CPU in low-memory mode" % exc)
            device = "cpu"
            gc.collect()
            model, precision = load_tsr_model(model_name, low_mem=True, precision=cpu_precision or "bf16")
            model.renderer.set_chunk_size(min(chunk, 4096))
            model.eval()
            use_autocast = precision == "bf16"
            if use_autocast:
                with torch.no_grad(), torch.autocast("cpu", dtype=torch.bfloat16):
                    scene_codes = model([model_input], device="cpu")
            else:
                with torch.no_grad():
                    scene_codes = model([model_input], device="cpu")
        else:
            raise
    scene_codes = scene_codes.float()
    gc.collect()

    prog("reconstructing_geometry", 0.58, "Extracting the surface mesh with marching cubes (resolution %d)" % mc_res)
    with torch.no_grad():
        if use_autocast:
            with torch.autocast("cpu", dtype=torch.bfloat16):
                meshes = model.extract_mesh(scene_codes, True, resolution=mc_res)
        else:
            meshes = model.extract_mesh(scene_codes, True, resolution=mc_res)
    if not meshes:
        raise PipelineError("TripoSR produced no mesh from this photograph")
    mesh = to_gradio_3d_orientation(meshes[0])
    del meshes, scene_codes, model
    gc.collect()

    prog("reconstructing_geometry", 0.80, "Cleaning the reconstructed mesh")
    mesh.merge_vertices()
    colours = np.asarray(mesh.visual.vertex_colors)[:, :3].astype(np.uint8)
    verts = np.asarray(mesh.vertices, dtype=np.float32)
    faces = np.asarray(mesh.faces, dtype=np.int64)
    raw_faces = int(len(faces))

    # Decimate to the target budget, carrying vertex colours across.
    if target_faces > 0 and raw_faces > target_faces:
        try:
            import fast_simplification
            from scipy.spatial import cKDTree

            reduction = 1.0 - float(target_faces) / float(raw_faces)
            nv, nf = fast_simplification.simplify(
                np.ascontiguousarray(verts), np.ascontiguousarray(faces.astype(np.int32)), target_reduction=reduction, agg=5
            )
            nv = np.asarray(nv, dtype=np.float32)
            nf = np.asarray(nf, dtype=np.int64)
            if len(nf) > 0:
                tree = cKDTree(verts)
                _, idx = tree.query(nv, k=1)
                verts, faces, colours = nv, nf, colours[np.asarray(idx)]
        except Exception as exc:  # noqa: BLE001
            emit("message", text="Decimation skipped (%s)" % exc)

    tmp = trimesh.Trimesh(vertices=verts, faces=faces, vertex_colors=colours, process=False)
    tmp.update_faces(tmp.nondegenerate_faces())
    tmp.remove_unreferenced_vertices()
    tmp = keep_largest_component(tmp)
    if len(tmp.faces) == 0:
        raise PipelineError("Reconstructed mesh is empty after cleanup")

    final_faces = int(len(tmp.faces))
    emit(
        "message",
        text="TripoSR mesh on %s: %d faces before cleanup, %d after decimation/cleanup" % (device, raw_faces, final_faces),
    )
    return {
        "device": device,
        "mesh": tmp,
        "raw_faces": raw_faces,
        "faces": final_faces,
        "verts": int(len(tmp.vertices)),
    }


# --------------------------------------------------------------------------
# Stage 4: generate textures (xatlas UV unwrap + vertex-colour bake)
# --------------------------------------------------------------------------
def rasterise_uv_triangles(uv_px, tri_colours, size):
    """Bake per-vertex colours into a texture image using the UV triangles.

    uv_px: (F, 3, 2) pixel coordinates with row 0 = v 1 (top of the image).
    tri_colours: (F, 3, 3) float 0..1 colours of each triangle's three vertices.
    """
    tex = np.zeros((size, size, 3), dtype=np.float32)
    filled = np.zeros((size, size), dtype=bool)
    f = uv_px.shape[0]
    for i in range(f):
        p0, p1, p2 = uv_px[i]
        c0, c1, c2 = tri_colours[i]
        x0 = int(np.floor(min(p0[0], p1[0], p2[0])))
        x1 = int(np.ceil(max(p0[0], p1[0], p2[0])))
        y0 = int(np.floor(min(p0[1], p1[1], p2[1])))
        y1 = int(np.ceil(max(p0[1], p1[1], p2[1])))
        if x0 < 0:
            x0 = 0
        if y0 < 0:
            y0 = 0
        if x1 > size - 1:
            x1 = size - 1
        if y1 > size - 1:
            y1 = size - 1
        if x1 < x0 or y1 < y0:
            continue
        xs = np.arange(x0, x1 + 1, dtype=np.float32) + 0.5
        ys = np.arange(y0, y1 + 1, dtype=np.float32) + 0.5
        gx, gy = np.meshgrid(xs, ys)
        d = (p1[1] - p2[1]) * (p0[0] - p2[0]) + (p2[0] - p1[0]) * (p0[1] - p2[1])
        if abs(d) < 1e-9:
            continue
        w0 = ((p1[1] - p2[1]) * (gx - p2[0]) + (p2[0] - p1[0]) * (gy - p2[1])) / d
        w1 = ((p2[1] - p0[1]) * (gx - p2[0]) + (p0[0] - p2[0]) * (gy - p2[1])) / d
        w2 = 1.0 - w0 - w1
        inside = (w0 >= -0.02) & (w1 >= -0.02) & (w2 >= -0.02)
        if not inside.any():
            continue
        c = (
            w0[..., None] * c0
            + w1[..., None] * c1
            + w2[..., None] * c2
        )
        sub = tex[y0 : y1 + 1, x0 : x1 + 1]
        sub[inside] = c[inside]
        filled[y0 : y1 + 1, x0 : x1 + 1] |= inside
    return tex, filled


def dilate_texture(tex, filled, passes=6):
    """Fill empty texels around charts so mipmapping does not show seams."""
    if filled.all() or not filled.any():
        return tex
    try:
        from scipy import ndimage

        dist, (iy, ix) = ndimage.distance_transform_edt(~filled, return_indices=True)
        out = tex.copy()
        limit = max(2.0, float(passes) * 2.0)
        mask = (~filled) & (dist <= limit)
        out[mask] = tex[iy[mask], ix[mask]]
        return out
    except Exception:  # noqa: BLE001
        return tex


def stage_textures(mesh, cols, size):
    import xatlas
    import trimesh
    from trimesh.visual.material import PBRMaterial
    import io

    stage("generating_textures", 0.05, "Unwrapping UVs with xatlas")
    verts = np.ascontiguousarray(mesh.vertices, dtype=np.float32)
    faces = np.ascontiguousarray(mesh.faces, dtype=np.uint32)
    vmapping, indices, uvs = xatlas.parametrize(verts, faces)
    vmapping = np.asarray(vmapping)
    uvs = np.asarray(uvs, dtype=np.float32)
    indices = np.asarray(indices, dtype=np.int64)
    colours = cols[vmapping].astype(np.float32) / 255.0
    new_verts = verts[vmapping]

    prog("generating_textures", 0.35, "Baking the %d px texture atlas" % size)
    # Texture rows: top row = v 1.0 (trimesh / OpenGL UV convention, flipped for glTF on export)
    uv_px = np.empty((indices.shape[0], 3, 2), dtype=np.float32)
    uv_px[:, :, 0] = uvs[indices][:, :, 0] * size
    uv_px[:, :, 1] = (1.0 - uvs[indices][:, :, 1]) * size
    tri_colours = colours[indices]
    tex, filled = rasterise_uv_triangles(uv_px, tri_colours, size)
    coverage = float(filled.mean())
    tex = dilate_texture(tex, filled, passes=8)
    tex_img = Image.fromarray((np.clip(tex, 0, 1) * 255.0).astype(np.uint8), "RGB")

    prog("generating_textures", 0.85, "Attaching the baked texture to the mesh")
    buf = io.BytesIO()
    tex_img.save(buf, format="PNG", optimize=True)
    buf.seek(0)
    tex_img_for_glb = Image.open(buf).convert("RGB")
    material = PBRMaterial(
        name="sole_baked",
        baseColorTexture=tex_img_for_glb,
        baseColorFactor=[1.0, 1.0, 1.0, 1.0],
        metallicFactor=0.0,
        roughnessFactor=0.72,
        doubleSided=False,
    )
    out = trimesh.Trimesh(vertices=new_verts, faces=indices, process=False)
    out.visual = trimesh.visual.TextureVisuals(uv=uvs, material=material)
    tstats = np.asarray(tex_img).reshape(-1, 3)
    emit(
        "message",
        text="Texture atlas %dx%d, chart coverage %.1f%%, %d UV vertices, colour mean %s std %s"
        % (
            size,
            size,
            coverage * 100,
            len(new_verts),
            np.round(tstats.mean(axis=0), 1).tolist(),
            np.round(tstats.std(axis=0), 1).tolist(),
        ),
    )
    return out, {"texture_res": size, "uv_coverage": round(coverage, 4), "uv_vertices": int(len(new_verts))}, tex_img


# --------------------------------------------------------------------------
# Stage 5: optimise + export
# --------------------------------------------------------------------------
def render_thumbnail(verts, faces, colours, out_path, size=640):
    """Software-rasterise the real mesh into a transparent PNG thumbnail."""
    c = np.asarray(verts, dtype=np.float32)
    centre = (c.min(axis=0) + c.max(axis=0)) / 2.0
    c = c - centre
    extent = float(np.abs(c).max())
    if extent <= 0:
        raise PipelineError("Mesh has zero size")
    c = c / extent  # fit in [-1, 1]

    az, el = np.radians(32.0), np.radians(20.0)
    ry = np.array([[np.cos(az), 0, np.sin(az)], [0, 1, 0], [-np.sin(az), 0, np.cos(az)]], dtype=np.float32)
    rx = np.array([[1, 0, 0], [0, np.cos(el), -np.sin(el)], [0, np.sin(el), np.cos(el)]], dtype=np.float32)
    rot = rx @ ry
    p = c @ rot.T

    scale = (size * 0.80) / 2.0
    sx = size / 2.0 + p[:, 0] * scale
    sy = size / 2.0 - p[:, 1] * scale
    depth = p[:, 2]

    tri = np.asarray(faces, dtype=np.int64)
    v0, v1, v2 = c[tri[:, 0]], c[tri[:, 1]], c[tri[:, 2]]
    n = np.cross(v1 - v0, v2 - v0)
    ln = np.linalg.norm(n, axis=1, keepdims=True)
    ln[ln == 0] = 1.0
    n = n / ln
    light = np.array([-0.35, 0.55, 0.76], dtype=np.float32)
    light /= np.linalg.norm(light)
    facing = (n @ rot.T @ light)  # normal in camera space dotted with light
    # camera looks down -z after rotation; keep faces facing the camera
    ncam = n @ rot.T
    visible = ncam[:, 2] > -0.05
    shade = np.clip(0.30 + 0.70 * np.abs(facing), 0.0, 1.0)

    col = np.clip(colours.astype(np.float32) / 255.0, 0, 1)
    img = np.zeros((size, size, 4), dtype=np.float32)
    zbuf = np.full((size, size), -1e9, dtype=np.float32)

    order = np.nonzero(visible)[0]
    px = np.stack([sx, sy], axis=1)
    for i in order:
        a, b, cc = tri[i]
        x0, y0 = px[a]
        x1, y1 = px[b]
        x2, y2 = px[cc]
        minx = max(int(np.floor(min(x0, x1, x2))), 0)
        maxx = min(int(np.ceil(max(x0, x1, x2))), size - 1)
        miny = max(int(np.floor(min(y0, y1, y2))), 0)
        maxy = min(int(np.ceil(max(y0, y1, y2))), size - 1)
        if maxx < minx or maxy < miny:
            continue
        d = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
        if abs(d) < 1e-9:
            continue
        gx, gy = np.meshgrid(np.arange(minx, maxx + 1, dtype=np.float32) + 0.5, np.arange(miny, maxy + 1, dtype=np.float32) + 0.5)
        w0 = ((y1 - y2) * (gx - x2) + (x2 - x1) * (gy - y2)) / d
        w1 = ((y2 - y0) * (gx - x2) + (x0 - x2) * (gy - y2)) / d
        w2 = 1.0 - w0 - w1
        inside = (w0 >= -0.001) & (w1 >= -0.001) & (w2 >= -0.001)
        if not inside.any():
            continue
        z = w0 * depth[a] + w1 * depth[b] + w2 * depth[cc]
        zb = zbuf[miny : maxy + 1, minx : maxx + 1]
        upd = inside & (z > zb)
        if not upd.any():
            continue
        rgb = w0[..., None] * col[a] + w1[..., None] * col[b] + w2[..., None] * col[cc]
        rgb = rgb * shade[i]
        sub = img[miny : maxy + 1, minx : maxx + 1]
        sub[upd, :3] = rgb[upd]
        sub[upd, 3] = 1.0
        zb[upd] = z[upd]

    out = (np.clip(img, 0, 1) * 255.0).astype(np.uint8)
    Image.fromarray(out, "RGBA").save(out_path, "PNG", optimize=True)
    return out_path


def stage_optimise(mesh, out_dir, tex_info, cols_for_thumb, meta):
    import trimesh

    stage("optimising_model", 0.05, "Cleaning topology and normalising the model")
    mesh.update_faces(mesh.nondegenerate_faces())
    mesh.remove_unreferenced_vertices()
    mesh.fix_normals(multibody=False)

    bounds = mesh.bounds
    centre = (bounds[0] + bounds[1]) / 2.0
    extent = float((bounds[1] - bounds[0]).max())
    if extent <= 0:
        raise PipelineError("Mesh has zero size")
    scale = 1.0 / extent
    matrix = np.eye(4)
    matrix[:3, :3] *= scale
    matrix[:3, 3] = -centre * scale
    mesh.apply_transform(matrix)
    mesh.metadata["normalised"] = True

    dims = {
        "x": float(bounds[1][0] - bounds[0][0]),
        "y": float(bounds[1][1] - bounds[0][1]),
        "z": float(bounds[1][2] - bounds[0][2]),
    }
    aspect = {k: round(v / extent, 4) for k, v in dims.items()}

    prog("optimising_model", 0.45, "Exporting GLB")
    glb_path = os.path.join(out_dir, "model.glb")
    mesh.export(glb_path)
    if not os.path.isfile(glb_path) or os.path.getsize(glb_path) < 500:
        raise PipelineError("GLB export failed (file missing or empty)")

    prog("optimising_model", 0.75, "Rendering preview thumbnail")
    thumb_path = os.path.join(out_dir, "thumb.png")
    try:
        # Pre-UV mesh and colours are passed in for the rasteriser.
        render_thumbnail(cols_for_thumb["verts"], cols_for_thumb["faces"], cols_for_thumb["colours"], thumb_path)
    except Exception as exc:  # noqa: BLE001
        emit("message", text="Thumbnail render skipped: %s" % exc)

    stats = {
        "tri_count": int(len(mesh.faces)),
        "vert_count": int(len(mesh.vertices)),
        "glb_bytes": int(os.path.getsize(glb_path)),
        "texture_res": tex_info["texture_res"],
        "uv_coverage": tex_info["uv_coverage"],
        "aspect": aspect,
        "thumbnail": os.path.isfile(thumb_path),
    }
    return glb_path, thumb_path, stats


# --------------------------------------------------------------------------
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--job", required=True)
    args = ap.parse_args()
    with open(args.job, "r", encoding="utf-8") as fh:
        job = json.load(fh)

    work_dir = job.get("work_dir") or os.path.join(os.path.dirname(os.path.abspath(args.job)), "work")
    out_dir = job.get("output_dir") or work_dir
    os.makedirs(work_dir, exist_ok=True)
    os.makedirs(out_dir, exist_ok=True)
    opts = job.get("options") or {}
    meta = job.get("meta") or {}
    views = job.get("views") or []
    started = time.time()
    current = "validating_images"

    try:
        if not views:
            raise PipelineError("No photographs were provided for this job")
        usable = stage_validate(views)

        current = "processing_photographs"
        canonical, model_input, avg_colour, methods = stage_process(
            usable, work_dir, float(opts.get("foreground_ratio", 0.85))
        )
        emit("message", text="Canonical view for reconstruction: %s (of %d usable photos)" % (canonical, len(usable)))

        current = "reconstructing_geometry"
        method = reconstruction_method(usable)
        rec = None
        if method == "multiview":
            try:
                rec = stage_reconstruct_multiview(usable, work_dir, opts)
            except MultiviewNotPossible as exc:
                emit("message", text="Multi-photo shape not possible (%s). Using the single-photo AI model." % exc)
                method = "triposr"
        if rec is None:
            rec = stage_reconstruct(model_input, work_dir, opts)
        mesh = rec["mesh"]

        current = "generating_textures"
        if method == "multiview":
            textured, tex_info, tex_img = stage_textures_multiview(mesh, rec, opts)
            cols_now = tex_info.pop("preview_colours")
            thumb_data = {
                "verts": np.asarray(textured.vertices, dtype=np.float32).copy(),
                "faces": np.asarray(textured.faces, dtype=np.int64).copy(),
                "colours": cols_now,
            }
        else:
            # keep vertex colours for the thumbnail before the UV unwrap splits vertices
            thumb_data = {
                "verts": np.asarray(mesh.vertices, dtype=np.float32).copy(),
                "faces": np.asarray(mesh.faces, dtype=np.int64).copy(),
                "colours": np.asarray(mesh.visual.vertex_colors)[:, :3].astype(np.uint8).copy(),
            }
            textured, tex_info, tex_img = stage_textures(mesh, thumb_data["colours"], int(opts.get("texture_size", 1024)))

        current = "optimising_model"
        glb_path, thumb_path, stats = stage_optimise(textured, out_dir, tex_info, thumb_data, meta)

        stats.update(
            {
                "device": rec["device"],
                "raw_faces": rec["raw_faces"],
                "views_used": len(usable),
                "views_uploaded": len(views),
                "canonical_view": canonical,
                "source_image": "input.png",
                "avg_foreground_rgb": avg_colour,
                "prep_methods": methods,
                "seconds": round(time.time() - started, 1),
                "recon_method": method,
                "texture_mode": tex_info.get("colour_mode", "atlas"),
                "shape_views": rec.get("shape_views"),
                "colour_sources": tex_info.get("colour_sources"),
                "engine": (
                    "Multi-photo silhouette (visual hull) + trimesh"
                    if method == "multiview"
                    else "TripoSR (stabilityai/TripoSR) + xatlas + trimesh"
                ),
                "units": "normalised (longest side = 1.0)",
            }
        )
        emit("message", text="Reconstruction finished in %.1f s on %s" % (stats["seconds"], rec["device"]))
        emit("result", glb=glb_path, thumbnail=thumb_path if os.path.isfile(thumb_path) else None, stats=stats)
        return 0
    except PipelineError as exc:
        emit("error", message=str(exc), stage=current)
        return 1
    except Exception as exc:  # noqa: BLE001
        traceback.print_exc(file=sys.stderr)
        emit("error", message="%s: %s" % (type(exc).__name__, exc), stage=current)
        return 1


if __name__ == "__main__":
    sys.exit(main())
