#!/usr/bin/env python3
"""Report whether the SoleVision reconstruction engine is ready.

Prints a single JSON object. Exit code 0 when the engine can run a job,
2 when something required is missing.
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "TripoSR"))

report = {
    "installed": False,
    "python": sys.version.split()[0],
    "missing": [],
    "device": "cpu",
    "devices": [],
    "model_cached": False,
    "weights_dir": os.path.join(HERE, "weights"),
    "rembg_cached": False,
    "engine": "TripoSR (stabilityai/TripoSR, MIT) + xatlas + trimesh",
}

try:
    import torch  # type: ignore

    report["torch"] = torch.__version__
    if torch.cuda.is_available():
        report["device"] = "cuda"
        report["devices"].append("cuda")
    mps = getattr(torch.backends, "mps", None)
    if mps is not None and mps.is_available():
        report["devices"].append("mps")
        if report["device"] == "cpu":
            report["device"] = "mps"
    report["devices"].append("cpu")
    forced = os.environ.get("SOLEVISION_DEVICE")
    if forced:
        report["device"] = forced
except Exception as exc:  # noqa: BLE001
    report["missing"].append("torch (%s)" % exc)

for mod in ("omegaconf", "PIL", "einops", "transformers", "trimesh", "huggingface_hub", "xatlas", "rembg", "onnxruntime"):
    try:
        __import__(mod)
    except Exception as exc:  # noqa: BLE001
        report["missing"].append("%s (%s)" % (mod, exc))

try:
    from torchmcubes import marching_cubes  # type: ignore  # noqa: F401
except Exception as exc:  # noqa: BLE001
    report["missing"].append("torchmcubes (%s)" % exc)

try:
    from tsr.system import TSR  # type: ignore  # noqa: F401
except Exception as exc:  # noqa: BLE001
    report["missing"].append("TripoSR source (%s)" % exc)

weights = os.environ.get("TRIPOSR_WEIGHTS", os.path.join(HERE, "weights"))
report["weights_dir"] = weights
if os.path.isdir(weights) and (
    os.path.isfile(os.path.join(weights, "model.ckpt")) or os.path.isfile(os.path.join(weights, "model.safetensors"))
):
    report["model_cached"] = True
hf_cache = os.environ.get("HF_HOME", os.path.expanduser("~/.cache/huggingface"))
for root, _dirs, files in os.walk(hf_cache):
    if any(f.startswith("model.") and f.endswith((".ckpt", ".safetensors")) for f in files):
        report["model_cached"] = True
        break
u2net_home = os.environ.get("U2NET_HOME", os.path.expanduser("~/.u2net"))
for cand in (os.path.join(u2net_home, "u2net.onnx"), os.path.join(HERE, "weights", "u2net.onnx")):
    if os.path.isfile(cand):
        report["rembg_cached"] = True
if os.path.isfile(os.path.join(weights, "u2net.onnx")):
    os.environ.setdefault("U2NET_HOME", weights)

report["installed"] = len(report["missing"]) == 0
print(json.dumps(report))
sys.exit(0 if report["installed"] else 2)
