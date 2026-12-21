#!/usr/bin/env bash
# SoleVision AI - reconstruction engine setup (macOS + Linux)
# Installs PyTorch, TripoSR dependencies, and clones the TripoSR source (MIT).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$HERE"

PYTHON="${PYTHON:-python3}"
echo "==> Using Python: $($PYTHON --version)"

if [ ! -d .venv ]; then
  echo "==> Creating virtual environment in engine/.venv"
  "$PYTHON" -m venv .venv
fi
# shellcheck disable=SC1091
source .venv/bin/activate

python -m pip install --upgrade pip "setuptools<75" wheel ninja

OS="$(uname -s)"
if [ "$OS" = "Darwin" ]; then
  echo "==> macOS detected: installing PyTorch (Metal / MPS accelerated on Apple Silicon)"
  pip install "torch==2.5.1" "torchvision==0.20.1"
else
  echo "==> Linux detected: installing CPU PyTorch"
  pip install "torch==2.5.1" "torchvision==0.20.1" --index-url https://download.pytorch.org/whl/cpu
fi

echo "==> Installing engine dependencies"
pip install -r requirements-engine.txt

echo "==> Installing TripoSR mesh extraction kernel compatibility shim (PyMCubes)"
# TripoSR imports torchmcubes; engine/torchmcubes.py provides that API on top of PyMCubes wheels.

if [ ! -d TripoSR/tsr ]; then
  echo "==> Cloning TripoSR (MIT license)"
  rm -rf TripoSR
  git clone --depth 1 https://github.com/VAST-AI-Research/TripoSR.git TripoSR
  # drop demo assets we do not need to keep the workspace small
  rm -rf TripoSR/figures TripoSR/examples
fi

# Low-memory (bfloat16) support: vertex colours must be cast to float32 before numpy
python - <<'PYEOF'
p = "TripoSR/tsr/system.py"
s = open(p).read()
old = "vertex_colors=color.cpu().numpy() if has_vertex_color else None,"
new = "vertex_colors=color.float().cpu().numpy() if has_vertex_color and color is not None else None,"
if old in s:
    open(p, "w").write(s.replace(old, new))
PYEOF

echo "==> Verifying engine"
python check_engine.py

echo ""
echo "Engine setup complete. The first reconstruction downloads the TripoSR weights (~1.7 GB) from Hugging Face into engine/weights."
