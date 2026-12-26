"""ScalarFlow: real smoke plumes, captured with cameras and reconstructed in 3D (Eckert, Um & Thuerey, SIGGRAPH Asia 2019).

Each ScalarFlow "simulation" is one real smoke plume released from the same box, filmed by 5 cameras and turned into a
100x178x100 density and velocity grid for 151 frames. The plumes are repeats of the same experiment, so they form an
ensemble: run = one plume, time = the frame.

This script
  1. downloads the chosen plumes (one .tar of about 4.7 GB each) and keeps only the density, velocity and
     description files (the input videos and images are skipped),
  2. shrinks each plume: every 5th frame (0, 5, ..., 145 = 30 frames) and the mean of every 2x2x2 voxels
     (50x89x50); the velocity becomes the distance moved over those 5 frames, in shrunk voxels,
  3. writes public/data/scalarflow/ (values as bytes, the speed and the coarse 3D velocity) like the other data sets.

Data: https://mediatum.ub.tum.de/1521788  (licence CC BY-NC-SA 4.0)

  python scripts/make_scalarflow.py                 (plumes 0..9; work files in ./scalarflow_work)
  python scripts/make_scalarflow.py 0 1 2 3         (choose the plumes)
"""

import gzip
import json
import pathlib
import shutil
import subprocess
import sys

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from make_velocity import write as write_velocity  # noqa: E402

URL = "https://dataserv.ub.tum.de/public.php/dav/files/m1521788/sim_{:06d}.tar"
WORK = pathlib.Path("scalarflow_work")
OUT = pathlib.Path("public/data/scalarflow")
FRAMES = range(0, 150, 5)  # density frames kept; velocity_k moves the smoke from frame k-1 to frame k


def download(n):
    """Stream plume n's tar and keep only density_*, velocity_* and description.json."""
    name = f"sim_{n:06d}"
    subprocess.run(
        f'curl -s -H "X-Requested-With: XMLHttpRequest" {URL.format(n)} | '
        f'tar -x -C {WORK} --wildcards "./{name}/density_0*" "./{name}/velocity_0*" "./{name}/description.json"',
        shell=True,
        check=True,
    )
    return WORK / name


def half(a):
    """Mean of every 2x2x2 voxels; a is (Z, Y, X, ...)."""
    Z, Y, X = (s // 2 * 2 for s in a.shape[:3])
    a = a[:Z, :Y, :X]
    return a.reshape(Z // 2, 2, Y // 2, 2, X // 2, 2, *a.shape[3:]).mean((1, 3, 5))


def shrink(n):
    small = WORK / f"sim_{n:06d}.npz"
    if small.exists():
        return small
    src = download(n)
    load = lambda f: np.load(src / f)["data"].astype(np.float32)  # noqa: E731
    dens, vel = [], []
    for t in FRAMES:
        dens.append(half(load(f"density_{t:06d}.npz")[..., 0]))
        moved = sum(load(f"velocity_{k:06d}.npz") for k in range(t + 1, t + 6))  # (x, y, z), full-size voxels
        vel.append(half(moved) / 2.0)
    desc = (src / "description.json").read_text() if (src / "description.json").exists() else "{}"
    np.savez_compressed(small, density=np.array(dens, np.float32), velocity=np.array(vel, np.float32), desc=desc)
    shutil.rmtree(src)
    print(f"  plume {n}: {small}", flush=True)
    return small


def main(plumes):
    WORK.mkdir(exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    runs = [np.load(shrink(n)) for n in plumes]
    dens = np.stack([r["density"] for r in runs])  # (M, T, Z, Y, X)
    vel = np.stack([r["velocity"] for r in runs])  # (M, T, Z, Y, X, 3), components x, y, z
    M, T, Z, Y, X = dens.shape
    top = float(np.percentile(dens, 99.9))  # the densest 0.1 % (the inflow) is clipped to 1
    v8 = np.round(np.clip(dens / top, 0, 1) * 255).astype(np.uint8)
    (OUT / "ensemble.u8.gz").write_bytes(gzip.compress(v8.tobytes(), 9))
    captures = []
    for r in runs:
        try:
            captures.append(json.loads(str(r["desc"]).replace(",\n\t]", "\n\t]")).get("capture", ""))
        except json.JSONDecodeError:
            captures.append("")
    meta = {
        "M": M,
        "T": T,
        "Z": Z,
        "Y": Y,
        "X": X,
        "data_file": "ensemble.u8.gz",
        "dtype": "uint8",
        "data_min": 0.0,
        "data_max": 1.0,
        "noise_sigma": 0.0,
        "members": [f"plume {n}" for n in plumes],
        "member_params": [float(n) for n in plumes],
        "captures": captures,
        "title": "ScalarFlow smoke plumes (real)",
        "description": (
            f"{M} real smoke plumes rising from the same box, each filmed by 5 cameras and reconstructed in 3D "
            "(ScalarFlow, Eckert, Um & Thuerey 2019). Run = one plume (the same experiment repeated), time = every "
            f"5th frame of 150. Values are smoke density, 1 = the densest 0.1 % (scaled by {top:.2f}). "
            "Grid 50x89x50 (half the original 100x178x100), y up. Licence CC BY-NC-SA 4.0."
        ),
        "source": "https://mediatum.ub.tum.de/1521788",
        "density_scale": round(top, 4),
        "view": {"time": 20, "raySteps": 256},  # opens with the plume well up
        "velocity_method": "exact (ScalarFlow reconstruction, summed over 5 frames)",
    }
    (OUT / "meta.json").write_text(json.dumps(meta, indent=2))
    # speed + coarse 3D velocity, written the same way as the other data sets (make_velocity.write)
    vel = np.moveaxis(vel, -1, 2)  # (M, T, 3, Z, Y, X)
    presence = v8.astype(np.float32) / 255.0
    write_velocity(OUT, meta, vel, presence, 0.04)
    print(f"wrote {OUT}: {M} plumes x {T} frames x {Z}x{Y}x{X}, {(OUT / 'ensemble.u8.gz').stat().st_size // 1024} KB")


if __name__ == "__main__":
    main([int(a) for a in sys.argv[1:]] or list(range(10)))
