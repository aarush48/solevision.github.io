"""Compatibility shim: provides the tiny `torchmcubes.marching_cubes` API that
TripoSR imports, backed by PyMCubes (which ships prebuilt wheels, so no C++
compiler or CUDA toolkit is needed).

TripoSR calls:  v_pos, t_pos_idx = marching_cubes(level_tensor, threshold)
and expects torch tensors back.
"""
import numpy as np
import torch
import mcubes


def marching_cubes(volume, thresh):
    vol = np.ascontiguousarray(volume.detach().cpu().float().numpy(), dtype=np.float32)
    verts, faces = mcubes.marching_cubes(vol, float(thresh))
    v = torch.from_numpy(np.ascontiguousarray(verts, dtype=np.float32))
    f = torch.from_numpy(np.ascontiguousarray(faces, dtype=np.int64))
    return v, f
