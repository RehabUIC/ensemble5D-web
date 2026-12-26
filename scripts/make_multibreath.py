"""Multi-breath 4DCT: one lung-cancer patient's chest CT over five consecutive breaths (Paul Scherrer Institute, Zenodo).

The data set (https://zenodo.org/records/10105598, licence CC BY 4.0) gives, for six patients of TCIA's 4D-Lung
collection, a 4DCT of 10 breathing phases for each of five consecutive breaths (MP1..MP5), made by carrying the
patient's measured breathing motion across their scans. Run = one breath, time = the breathing phase.

The images (.mha, 512 x 512 x 84, 0.977 x 0.977 x 3 mm, HU, outside the body set to -1000) are brought to the
layout and scale of the Lung 119 data set so the two can be compared:
  - 3.906 mm voxels (the mean of 4 x 4 pixels in each slice, the slices resampled from 3 mm),
  - axes as lung119: x = right to left, y = feet (0) to head, z = front (0) to back, cropped to the body,
  - values v = (HU + 1000) / 1400: air 0, lung about 0.04-0.43, soft tissue 0.7-0.78, bone up to 1.
Then the velocity is estimated with optical flow (scripts/make_velocity.py).

  python scripts/make_multibreath.py            (patient P114; P107 P112 P113 P115 P117 also exist)
  python scripts/make_multibreath.py P113
"""

import gzip
import json
import pathlib
import re
import subprocess
import sys
import tarfile

import numpy as np
from scipy.ndimage import zoom

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import make_velocity  # noqa: E402

URL = "https://zenodo.org/api/records/10105598/files/{}.tar.gz/content"
WORK = pathlib.Path("multibreath_work")
MM = 3.90625


def read_mha(data: bytes):
    end = data.find(b"ElementDataFile = LOCAL\n") + len(b"ElementDataFile = LOCAL\n")
    head = data[:end].decode()
    dims = [int(n) for n in re.search(r"DimSize = (.*)", head).group(1).split()]
    spacing = [float(n) for n in re.search(r"ElementSpacing = (.*)", head).group(1).split()]
    assert "MET_SHORT" in head and "CompressedData = False" in head
    return np.frombuffer(data[end:], np.int16).reshape(dims[::-1]).astype(np.float32), spacing


def to_lung119(hu, spacing):
    """(slices I->S, rows A->P, cols R->L) at the scan's spacing -> (z front->back, y feet->head, x) at 3.906 mm."""
    S, R, C = hu.shape
    f = round(MM / spacing[0])
    hu = hu[:, : R // f * f, : C // f * f].reshape(S, R // f, f, C // f, f).mean((2, 4))
    hu = zoom(hu, (spacing[2] / MM, 1, 1), order=1)
    return np.transpose(hu, (1, 0, 2))


def main(patient):
    WORK.mkdir(exist_ok=True)
    tgz = WORK / f"{patient}.tar.gz"
    if not tgz.exists():
        subprocess.run(["curl", "-sL", URL.format(patient), "-o", str(tgz)], check=True)
    frames = {}
    with tarfile.open(tgz) as tar:
        for m in tar:
            g = re.search(r"MP(\d)_ph(\d)_masked\.mha$", m.name)
            if g:
                frames[(int(g[1]), int(g[2]))] = to_lung119(*read_mha(tar.extractfile(m).read()))
    breaths = sorted({b for b, _ in frames})
    phases = sorted({p for _, p in frames})
    vol = np.stack([np.stack([frames[(b, p)] for p in phases]) for b in breaths])  # (M, T, Z, Y, X) in HU
    body = (vol > -900).any(axis=(0, 1, 3, 4))  # front-to-back slices holding any body
    z0, z1 = np.flatnonzero(body)[[0, -1]]
    vol = vol[:, :, max(z0 - 2, 0) : z1 + 3]
    M, T, Z, Y, X = vol.shape
    v8 = np.round(np.clip((vol + 1000) / 1400, 0, 1) * 255).astype(np.uint8)
    out = pathlib.Path("public/data") / f"multibreath_{patient.lower()}"
    out.mkdir(parents=True, exist_ok=True)
    (out / "ensemble.u8.gz").write_bytes(gzip.compress(v8.tobytes(), 9))
    # noise: the spread of air outside the body (as the other CT data sets)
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
        "noise_sigma": 0.00243,
        "members": [f"breath {b}" for b in breaths],
        "member_params": [float(b) for b in breaths],
        "hu_offset": -1000,
        "hu_scale": 1400,
        "voxel_mm": MM,
        "title": f"Multi-breath 4DCT, patient {patient} (real)",
        "description": (
            f"A lung-cancer patient's chest CT ({patient}, from TCIA 4D-Lung) over {M} consecutive breaths (runs), "
            f"{T} breathing phases each (time), at 3.9 mm voxels like Lung 119. The breaths carry the patient's own "
            "measured breathing motion (Paul Scherrer Institute, Zenodo 10105598, CC BY 4.0). Values are CT numbers: "
            "v = (HU + 1000) / 1400 — air 0, lung about 0.04–0.43, soft tissue 0.7–0.78, bone up to 1. It opens in "
            "the lung window (−950 … −400 HU)."
        ),
        "source": "https://zenodo.org/records/10105598",
        "view": {"windowOn": True, "windowLo": 0.0357, "windowHi": 0.4286, "raySteps": 512},
    }
    (out / "meta.json").write_text(json.dumps(meta, indent=2))
    print(f"wrote {out}: {M} breaths x {T} phases x {Z}x{Y}x{X}, {(out / 'ensemble.u8.gz').stat().st_size // 1024} KB")
    make_velocity.estimate(out.name)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "P114")
