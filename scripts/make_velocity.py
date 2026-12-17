"""Velocity of the tissue in each data set, for "Value means: Velocity" in the viewer.

For every run and time step it finds how far each voxel's content moves to the next time step (3D optical flow,
pyramidal Lucas-Kanade: match each small neighbourhood in frame t to frame t+1, coarse to fine). The velocity at time t
is the mean of the step before and the step after, in voxels per time step. Where there is no tissue (empty air
outside the body) the speed is 0.

Writes into public/data/<name>/:
  velocity.u8.gz   the speed of every voxel, same layout as the data (byte / 255 * speed_max voxels per step)
  flow.i8.gz       the 3D velocity on a coarse grid (every `stride` voxels), 3 signed bytes per point
                   (x, y, z; byte / 127 * speed_max), layout ((((run * T + t) * gz + k) * gy + j) * gx + i) * 3
and adds a "velocity" entry to meta.json.

  python scripts/make_velocity.py ball_speed chest lung119      (the synthetic lungs use their exact motion:
                                                               scripts/make_lungs.py writes theirs)
"""

import gzip
import json
import pathlib
import sys
import time

import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates, zoom


def load(name):
    d = pathlib.Path("public/data") / name
    meta = json.loads((d / "meta.json").read_text())
    raw = gzip.decompress((d / meta["data_file"]).read_bytes())
    shape = (meta["M"], meta["T"], meta["Z"], meta["Y"], meta["X"])
    if meta.get("dtype") == "uint8":
        v = np.frombuffer(raw, np.uint8).reshape(shape).astype(np.float32) / 255.0
        v = meta["data_min"] + v * (meta["data_max"] - meta["data_min"])
    else:
        v = np.frombuffer(raw, np.float32).reshape(shape)
    return d, meta, v


def lk_level(a, b, u, iters=3, window=2.0):
    """Refine flow u (3, Z, Y, X; order z, y, x) so that b(p + u) matches a(p)."""
    grid = np.indices(a.shape, dtype=np.float32)
    for _ in range(iters):
        bw = map_coordinates(b, grid + u, order=1, mode="nearest")
        m = 0.5 * (a + bw)
        gz, gy, gx = np.gradient(m)
        it = bw - a
        g = (gz, gy, gx)
        S = np.empty(a.shape + (3, 3), np.float32)
        r = np.empty(a.shape + (3,), np.float32)
        for i in range(3):
            r[..., i] = -gaussian_filter(g[i] * it, window)
            for j in range(i, 3):
                S[..., i, j] = S[..., j, i] = gaussian_filter(g[i] * g[j], window)
        lam = 1e-3 * float(np.mean(S[..., 0, 0] + S[..., 1, 1] + S[..., 2, 2])) + 1e-9
        S += lam * np.eye(3, dtype=np.float32)
        du = np.linalg.solve(S, r[..., None])[..., 0]
        u = u + np.moveaxis(du, -1, 0)
        u = np.stack([gaussian_filter(c, 1.0) for c in u])
    return u


def flow(a, b, levels=2):
    """Pyramidal Lucas-Kanade: displacement (z, y, x) in voxels from frame a to frame b."""
    a = gaussian_filter(a, 1.0)
    b = gaussian_filter(b, 1.0)
    pa, pb = [a], [b]
    for _ in range(levels - 1):
        pa.append(zoom(pa[-1], 0.5, order=1))
        pb.append(zoom(pb[-1], 0.5, order=1))
    u = np.zeros((3,) + pa[-1].shape, np.float32)
    for lv in range(levels - 1, -1, -1):
        if u.shape[1:] != pa[lv].shape:
            f = [n / o for n, o in zip(pa[lv].shape, u.shape[1:])]
            u = np.stack([zoom(c, f, order=1) * s for c, s in zip(u, f)])
        u = lk_level(pa[lv], pb[lv], u)
    return u


def write(d, meta, vel, presence, threshold):
    """vel: (M, T, 3, Z, Y, X) in voxels per step, components (x, y, z). Masks empty air, writes the files."""
    M, T, Z, Y, X = presence.shape
    speed = np.sqrt((vel**2).sum(axis=2))
    speed *= presence > threshold
    inside = speed[presence > threshold]
    smax = float(np.percentile(inside, 99.5)) if inside.size else 1.0
    smax = max(smax, 1e-6)
    (d / "velocity.u8.gz").write_bytes(
        gzip.compress(np.round(np.clip(speed / smax, 0, 1) * 255).astype(np.uint8).tobytes(), 9)
    )
    stride = max(2, round(max(X, Y, Z) / 16))
    zi = np.arange(stride // 2, Z, stride)
    yi = np.arange(stride // 2, Y, stride)
    xi = np.arange(stride // 2, X, stride)
    g = vel[:, :, :, zi][:, :, :, :, yi][:, :, :, :, :, xi]  # (M, T, 3, gz, gy, gx)
    keep = (presence[:, :, zi][:, :, :, yi][:, :, :, :, xi] > threshold)[:, :, None]
    g = np.where(keep, g, 0)
    g8 = np.round(np.clip(g / smax, -1, 1) * 127).astype(np.int8)
    g8 = np.moveaxis(g8, 2, -1)  # (M, T, gz, gy, gx, 3)
    (d / "flow.i8.gz").write_bytes(gzip.compress(g8.tobytes(), 9))
    meta["velocity"] = {
        "file": "velocity.u8.gz",
        "speed_max": round(smax, 4),
        "units": "voxels per time step",
        "flow_file": "flow.i8.gz",
        "stride": stride,
        "grid": [len(xi), len(yi), len(zi)],
        "first": stride // 2,
        "method": meta.get("velocity_method", "estimated (optical flow)"),
    }
    meta.pop("velocity_method", None)
    (d / "meta.json").write_text(json.dumps(meta, indent=2))
    mm = meta.get("voxel_mm")
    print(
        f"  speed max {smax:.3f} voxels/step" + (f" = {smax * mm:.1f} mm/step" if mm else ""),
        f"grid {len(xi)}x{len(yi)}x{len(zi)} every {stride}",
        f"files {(d / 'velocity.u8.gz').stat().st_size // 1024} + {(d / 'flow.i8.gz').stat().st_size // 1024} KB",
    )


def estimate(name):
    d, meta, v = load(name)
    M, T, Z, Y, X = v.shape
    t0 = time.time()
    vel = np.zeros((M, T, 3, Z, Y, X), np.float32)
    for e in range(M):
        steps = [flow(v[e, t], v[e, t + 1]) for t in range(T - 1)]  # (z, y, x) order
        for t in range(T):
            parts = [steps[k] for k in (t - 1, t) if 0 <= k < T - 1]
            u = sum(parts) / len(parts)
            vel[e, t] = u[::-1]  # → (x, y, z)
        print(f"  {name} run {e + 1}/{M}  {time.time() - t0:.0f} s", flush=True)
    threshold = 0.04 * (meta["data_max"] - meta["data_min"]) + meta["data_min"]
    write(d, meta, vel, v, threshold)


if __name__ == "__main__":
    for n in sys.argv[1:]:
        print(n)
        estimate(n)
