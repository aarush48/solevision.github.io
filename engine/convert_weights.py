#!/usr/bin/env python3
"""Stream-convert the TripoSR checkpoint (fp32, 1.7 GB) to a bf16 safetensors file.

Reads the zip checkpoint one tensor at a time so peak RAM stays low (about
1.1 GB), which lets the engine run on machines with 4 GB RAM.

Usage: python convert_weights.py --src model.ckpt --dst triposr_bf16.safetensors
"""
import argparse
import io
import json
import os
import pickle
import sys
import zipfile

import numpy as np

STORAGE_DTYPES = {
    "FloatStorage": ("float32", np.float32),
    "HalfStorage": ("float16", np.float16),
    "BFloat16Storage": ("bfloat16", None),
    "DoubleStorage": ("float64", np.float64),
    "LongStorage": ("int64", np.int64),
    "IntStorage": ("int32", np.int32),
    "ShortStorage": ("int16", np.int16),
    "CharStorage": ("int8", np.int8),
    "ByteStorage": ("uint8", np.uint8),
    "BoolStorage": ("bool", np.bool_),
}


class StorageRef:
    def __init__(self, key, storage_type, numel):
        self.key = key
        self.storage_type = storage_type
        self.numel = numel


class TensorRef:
    def __init__(self, storage, offset, shape, stride):
        self.storage = storage
        self.offset = offset
        self.shape = tuple(shape)
        self.stride = tuple(stride)


def _fake_rebuild_tensor_v2(storage, storage_offset, size, stride, requires_grad=False, backward_hooks=None, metadata=None):
    return TensorRef(storage, storage_offset, size, stride)


def _fake_rebuild_parameter(data, requires_grad=True, backward_hooks=None, state=None):
    return data


class _Unpickler(pickle.Unpickler):
    def persistent_load(self, pid):
        # ('storage', 'FloatStorage', '0', 'cpu', 768)
        _tag, storage_type, key, _location, numel = pid
        return StorageRef(str(key), storage_type, int(numel))

    def find_class(self, module, name):
        if module.startswith("torch") and name in ("_rebuild_tensor_v2", "_rebuild_tensor"):
            return _fake_rebuild_tensor_v2
        if module.startswith("torch") and name == "_rebuild_parameter":
            return _fake_rebuild_parameter
        if module == "collections" and name == "OrderedDict":
            import collections

            return collections.OrderedDict
        return super().find_class(module, name)


def convert(src, dst, to_dtype="bfloat16"):
    import torch
    from safetensors.torch import save_file

    out = {}
    with zipfile.ZipFile(src) as zf:
        names = zf.namelist()
        prefix = names[0].split("/")[0] + "/"
        pkl_name = prefix + "data.pkl"
        if pkl_name not in names:
            cands = [n for n in names if n.endswith("data.pkl")]
            if not cands:
                raise RuntimeError("Checkpoint is not a PyTorch zip archive (no data.pkl)")
            pkl_name = cands[0]
            prefix = pkl_name[: -len("data.pkl")]
        order = _Unpickler(io.BytesIO(zf.read(pkl_name))).load()

        def load_tensor(ref):
            if not isinstance(ref, TensorRef):
                raise RuntimeError("Unsupported checkpoint entry")
            st = ref.storage.storage_type
            st_name = st if isinstance(st, str) else getattr(st, "__name__", str(st))
            dtype_name, np_dtype = STORAGE_DTYPES[st_name]
            raw = zf.read(prefix + "data/" + ref.storage.key)
            if dtype_name == "bfloat16":
                arr_u16 = np.frombuffer(raw, dtype=np.uint16)
                t = torch.from_numpy(arr_u16.copy()).view(torch.bfloat16)
            else:
                arr = np.frombuffer(raw, dtype=np_dtype)
                t = torch.from_numpy(arr.copy())
            # apply offset / shape / stride
            if ref.offset:
                t = t[ref.offset :]
            n = 1
            for s in ref.shape:
                n *= s
            if n == 0:
                t = torch.empty(ref.shape, dtype=t.dtype)
            else:
                # as_strided on a 1-D base tensor with element strides
                t = torch.as_strided(t, size=ref.shape, stride=ref.stride)
            return t.clone()

        for key, ref in order.items():
            if not isinstance(ref, TensorRef):
                continue
            t = load_tensor(ref)
            if t.is_floating_point():
                t = t.to(torch.bfloat16 if to_dtype == "bfloat16" else torch.float16)
            if to_dtype == "bfloat16" and t.dtype == torch.float32:
                t = t.to(torch.bfloat16)
            out[key] = t.contiguous()
            del t

    os.makedirs(os.path.dirname(os.path.abspath(dst)), exist_ok=True)
    tmp = dst + ".tmp"
    save_file(out, tmp)
    os.replace(tmp, dst)
    meta = {
        "dst": dst,
        "tensors": len(out),
        "params": int(sum(t.numel() for t in out.values())),
        "bytes": os.path.getsize(dst),
        "dtype": to_dtype,
    }
    del out
    return meta


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True)
    ap.add_argument("--dst", required=True)
    ap.add_argument("--dtype", default="bfloat16", choices=["bfloat16", "float16"])
    args = ap.parse_args()
    meta = convert(args.src, args.dst, args.dtype)
    print(json.dumps({"ok": True, **meta}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
