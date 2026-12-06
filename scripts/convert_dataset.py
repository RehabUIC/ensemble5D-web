"""Turn a dataset from the Unity viewer (StreamingAssets/<name>/meta.json + ensemble.raw) into the web format.

Usage:  python scripts/convert_dataset.py <unity-folder> <name>
Writes: public/data/<name>/meta.json and public/data/<name>/ensemble.f32.gz

The values stay float32 (exact, the same numbers as in Unity); gzip makes them small, and the browser
unpacks them while loading. Layout: index = (((run * T + time) * Z + z) * Y + y) * X + x.
"""

import gzip
import json
import pathlib
import sys

KEEP = ["M", "T", "Z", "Y", "X", "data_min", "data_max", "noise_sigma", "members", "member_params",
        "hu_offset", "hu_scale", "voxel_mm"]


def main() -> None:
    src, name = pathlib.Path(sys.argv[1]), sys.argv[2]
    meta = json.loads((src / "meta.json").read_text())
    out = {k: meta[k] for k in KEEP if k in meta}
    out["data_file"] = "ensemble.f32.gz"
    raw = (src / meta["data_file"]).read_bytes()
    expected = meta["M"] * meta["T"] * meta["Z"] * meta["Y"] * meta["X"] * 4
    if len(raw) != expected:
        raise SystemExit(f"{meta['data_file']} has {len(raw)} bytes, expected {expected}")
    dst = pathlib.Path("public/data") / name
    dst.mkdir(parents=True, exist_ok=True)
    (dst / "meta.json").write_text(json.dumps(out, indent=2))
    (dst / "ensemble.f32.gz").write_bytes(gzip.compress(raw, 9))
    print(f"wrote {dst}: {meta['M']} runs x {meta['T']} steps, grid {meta['X']}x{meta['Y']}x{meta['Z']}")


if __name__ == "__main__":
    main()
