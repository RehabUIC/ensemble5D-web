"""Make the synthetic "lungs" ensemble: 10 runs, one breath each, as a gas-ventilation CT (xenon-enhanced CT,
a real lung CT technique: the image shows the inhaled gas). Each voxel's value is the gas there, 0 (none) .. 1.

Usage:  python scripts/make_lungs.py
Writes: public/data/lungs/meta.json and public/data/lungs/ensemble.u8.gz  (values as bytes, 0..255 = 0..1)

Anatomy (end-expiration reference, centimetres; x = patient left (+) / right (-), y = up, z = front (+)):
  trachea → carina → two main bronchi → a bronchial tree; two lungs (domed apex, diaphragm dome below, the right
  lung bigger, a cardiac notch in the left); a vessel tree from each hilum (dark lines: blood holds no gas).
Breathing: the diaphragm moves down and the chest out (the lungs grow), gas enters the airways first, then the
lungs, then leaves. The lower and back (dependent) lung gets more gas and gets it later.

The runs (p = breathing rate, the run parameter): built so every pair of the "TF vs MF combinations" sheet shows
its effect.
  timing law     peak time falls with p (faster breathers peak earlier)  → mean/max gap, κ̂, the slope over p
  regional lag   the dependent lung lags more in slow breathers           → κ(x) changes across the lung
  depth          m03 deep, m06 shallow                                   → magnitude disagreement (std over runs)
  regimes        m07–m09 obstructive (slow, incomplete exhale, trapped gas) → shape, trough, duration above h
  violators      m05 starts late (breath-hold), m10 hiccups (double peak) → flagged runs, ambiguous timing
  collapse       m02: a collapsed patch, right lower lobe (no gas, no peak) → per-voxel outliers, no-signal runs
                 m08: a poorly ventilated patch, left lower lobe
  offset         m04: a constant scanner offset                          → runs that differ only by a constant
  noise          CT noise σ = 0.012                                       → the dead band θ, the one-clear-peak test
"""

import gzip
import json
import pathlib

import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates

RNG = np.random.default_rng(7)
X, Y, Z, T = 64, 60, 44, 20  # 5 mm voxels: 32 × 30 × 22 cm
VOX = 0.5  # cm
NOISE = 0.012

# ---------------------------------------------------------------- the runs
#        name   p     depth  kind
RUNS = [
    ("m01", 1.70, 0.75, "healthy"),
    ("m02", 1.60, 0.75, "collapse"),
    ("m03", 1.50, 1.00, "deep"),
    ("m04", 1.40, 0.75, "offset"),
    ("m05", 1.30, 0.75, "late"),
    ("m06", 1.20, 0.45, "shallow"),
    ("m07", 1.10, 0.60, "obstructive"),
    ("m08", 1.00, 0.55, "obstructive_patch"),
    ("m09", 0.90, 0.60, "obstructive"),
    ("m10", 0.80, 0.75, "hiccup"),
]

# ---------------------------------------------------------------- geometry (reference = end-expiration)
xs = (np.arange(X) + 0.5) * VOX - X * VOX / 2
ys = (np.arange(Y) + 0.5) * VOX - Y * VOX / 2
zs = (np.arange(Z) + 0.5) * VOX - Z * VOX / 2
GZ, GY, GX = np.meshgrid(zs, ys, xs, indexing="ij")  # arrays shaped (Z, Y, X): index (z * Y + y) * X + x

LUNGS = [  # centre, radii, superellipse exponent
    dict(c=(-7.0, 1.0, -0.6), r=(6.0, 12.6, 8.6), dome=-8.6),  # right (bigger, higher diaphragm: the liver)
    dict(c=(7.2, 0.6, -0.6), r=(5.5, 12.2, 8.6), dome=-9.6),  # left
]
APEX = 13.4
HEART = dict(c=(2.6, -5.6, 3.2), r=(6.2, 4.6, 5.6))


def lung_inside(x, y, z):
    """Signed-ish inside test of the reference lungs (True inside), without the heart and mediastinum."""
    inside = np.zeros(x.shape, bool)
    for L in LUNGS:
        cx, cy, cz = L["c"]
        rx, ry, rz = L["r"]
        e = (np.abs((x - cx) / rx) ** 2.4 + np.abs((y - cy) / ry) ** 2 + np.abs((z - cz) / rz) ** 2.2)
        dome = L["dome"] + 2.6 * (1 - ((x - cx) / 6.5) ** 2 - (z / 8.5) ** 2)  # the diaphragm dome
        inside |= (e < 1) & (y > dome)
    hx, hy, hz = HEART["c"]
    hr = HEART["r"]
    heart = ((x - hx) / hr[0]) ** 2 + ((y - hy) / hr[1]) ** 2 + ((z - hz) / hr[2]) ** 2 < 1
    spine = ((x / 2.2) ** 2 + ((z + 9.0) / 2.6) ** 2) < 1
    medi = np.abs(x - 0.4) < 1.6
    return inside & ~heart & ~spine & ~medi


# ---------------------------------------------------------------- the trees, rasterised on a finer reference grid
F = 2
fx = (np.arange(X * F) + 0.5) * VOX / F - X * VOX / 2
fy = (np.arange(Y * F) + 0.5) * VOX / F - Y * VOX / 2
fz = (np.arange(Z * F) + 0.5) * VOX / F - Z * VOX / 2
FZ, FY, FX = np.meshgrid(fz, fy, fx, indexing="ij")
fine_inside = lung_inside(FX, FY, FZ)


def draw_segment(field, a, b, r):
    """Max-paint a tube from a to b of radius r (cm) into field (soft edge)."""
    lo = np.minimum(a, b) - r - 1
    hi = np.maximum(a, b) + r + 1
    ix = np.where((fx >= lo[0]) & (fx <= hi[0]))[0]
    iy = np.where((fy >= lo[1]) & (fy <= hi[1]))[0]
    iz = np.where((fz >= lo[2]) & (fz <= hi[2]))[0]
    if not len(ix) or not len(iy) or not len(iz):
        return
    sub = np.ix_(iz, iy, ix)
    P = np.stack([FX[sub], FY[sub], FZ[sub]], -1)
    ab = b - a
    t = np.clip(((P - a) @ ab) / max(ab @ ab, 1e-9), 0, 1)
    d = np.linalg.norm(P - (a + t[..., None] * ab), axis=-1)
    v = np.clip(1 - (d - r) / (VOX / F), 0, 1)
    field[sub] = np.maximum(field[sub], v)


def grow(field, start, direction, length, radius, depth, keep_inside):
    """A branching tree: each branch splits in two, shorter and thinner, bending away from its parent."""
    if depth == 0 or radius < 0.12:
        return
    d = direction / np.linalg.norm(direction)
    end = start + d * length
    if keep_inside:
        i = np.clip(((end + [X * VOX / 2, Y * VOX / 2, Z * VOX / 2]) / (VOX / F)).astype(int), 0, [X * F - 1, Y * F - 1, Z * F - 1])
        if not fine_inside[i[2], i[1], i[0]]:
            end = start + d * length * 0.5
    draw_segment(field, start, end, radius)
    for _ in range(2):
        nd = d + RNG.normal(0, 0.55, 3)
        grow(field, end, nd, length * 0.78, radius * 0.72, depth - 1, keep_inside)


airways = np.zeros(FX.shape, np.float32)
vessels = np.zeros(FX.shape, np.float32)
carina = np.array([0.3, 6.0, 1.2])
draw_segment(airways, np.array([0.3, 16.0, 1.6]), carina, 0.95)  # trachea
hila = [np.array([-4.6, 2.6, 0.3]), np.array([4.8, 1.8, 0.1])]
for h, side in zip(hila, (-1, 1)):
    draw_segment(airways, carina, h, 0.7)  # main bronchi
    for k in range(5):  # lobar / segmental bronchi
        dirn = np.array([side * 1.0, RNG.uniform(-1.4, 1.2), RNG.uniform(-0.9, 0.9)])
        grow(airways, h, dirn, 3.6, 0.48, 4, True)
    for k in range(12):  # pulmonary vessels from each hilum
        dirn = np.array([side * 1.0, RNG.uniform(-1.7, 1.4), RNG.uniform(-1.1, 1.1)])
        grow(vessels, h + RNG.normal(0, 0.4, 3), dirn, 3.6, 0.5, 6, True)
airways = gaussian_filter(airways, 0.6)
# the lung tissue is not even: a soft mottled texture (secondary lobules), fixed to the tissue so it moves with it
texture = gaussian_filter(RNG.normal(0, 1, FX.shape), 2.2)
texture = 1 + 0.16 * texture / texture.std()
vessels = gaussian_filter(vessels, 0.6)

# patches (reference centres): m02 collapsed right lower lobe at the back, m08 a poorly ventilated left lower patch
PATCH_R = (np.array([-8.0, -5.5, -5.0]), 3.4)
PATCH_L = (np.array([8.2, -6.0, -3.5]), 3.0)


def sample_fine(field, x, y, z):
    """Sample a fine reference-grid field at reference points (cm)."""
    c = np.stack([(z + Z * VOX / 2) / (VOX / F) - 0.5, (y + Y * VOX / 2) / (VOX / F) - 0.5, (x + X * VOX / 2) / (VOX / F) - 0.5])
    return map_coordinates(field, c.reshape(3, -1), order=1, mode="constant").reshape(x.shape)


# ---------------------------------------------------------------- one breath
def waveform(s, Ti, Te, kind):
    """Lung volume over one breath (0 = end-expiration, 1 = full), s = steps since the breath started."""
    w = np.zeros_like(s, dtype=float)
    up = (s >= 0) & (s < Ti)
    w[up] = 0.5 * (1 - np.cos(np.pi * s[up] / Ti))
    down = s >= Ti
    se = s[down] - Ti
    if kind.startswith("obstructive"):
        trap = 0.3  # slow, incomplete exhale: gas stays trapped
        w[down] = trap + (1 - trap) * np.exp(-se / 6.0)
        # the previous breath's gas is still washing out before this breath starts: the low point is just
        # before the inhale (at a different time in each run), not at the start
        pre = s < 0
        w[pre] = trap * np.exp(-(s[pre] + 7.0) / 4.0).clip(max=1.0)
    else:
        w[down] = 0.5 * (1 + np.cos(np.pi * np.minimum(se / Te, 1)))
    if kind == "hiccup":  # a second, smaller breath in the exhale: two peaks
        w += 0.55 * np.exp(-(((s - (Ti + 4.0)) / 1.1) ** 2))
    return w


def run_timing(p, kind):
    onset = 1.0 + 3.0 * (1.7 - p) / 0.9 + RNG.normal(0, 0.15)  # the timing law: faster breath starts earlier
    Ti = 4.4 * 1.3 / p  # and its inhale is shorter
    Te = 1.35 * Ti
    if kind == "late":
        onset += 4.0  # breath-hold before the breath: breaks the law
    return onset, Ti, Te


ref_inside = lung_inside(GX, GY, GZ)
out = np.zeros((len(RUNS), T, Z, Y, X), np.float32)
for e, (name, p, depth, kind) in enumerate(RUNS):
    onset, Ti, Te = run_timing(p, kind)
    for t in range(T):
        v = float(waveform(np.array([t - onset]), Ti, Te, kind)[0])
        v = min(v, 1.2)
        # the lungs grow: the reference point of each voxel (apex and spine fixed)
        sx, sy, sz = 1 + 0.05 * v, 1 + 0.17 * v, 1 + 0.07 * v
        cx = np.where(GX < 0, LUNGS[0]["c"][0], LUNGS[1]["c"][0])
        rx = cx + (GX - cx) / sx
        ry = APEX - (APEX - GY) / sy
        rz = -9.0 + (GZ + 9.0) / sz
        inside = lung_inside(rx, ry, rz)
        # dependent lung (lower, back): more gas, later
        dep = np.clip(0.5 - 0.04 * rz - 0.03 * ry, 0, 1)
        lag = dep * 2.6 * (1.3 / p) - 0.8  # the lag grows in slow breathers: κ(x) changes across the lung
        wl = waveform(t - onset - lag, Ti, Te, kind)
        gas = depth * (0.6 + 0.4 * dep) * wl
        base = 0.05 + (0.06 if kind.startswith("obstructive") else 0.0)  # residual gas; hyperinflation
        lung = np.where(inside, (base + gas) * sample_fine(texture, rx, ry, rz), 0.0)
        # patches
        if kind == "collapse":
            d = np.linalg.norm(np.stack([rx, ry, rz], -1) - PATCH_R[0], axis=-1)
            lung = np.where(inside & (d < PATCH_R[1]), 0.0, lung)  # collapsed: no gas, no peak
        if kind == "obstructive_patch":
            d = np.linalg.norm(np.stack([rx, ry, rz], -1) - PATCH_L[0], axis=-1)
            lung = np.where(inside & (d < PATCH_L[1]), base + 0.25 * gas, lung)
        # vessels: blood holds no gas
        ves = sample_fine(vessels, rx, ry, rz)
        lung = lung * (1 - 0.85 * ves)
        # airways: gas arrives first and leaves first; pure gas at the top of a breath
        wa = float(waveform(np.array([t - onset + 1.2]), Ti, Te, kind)[0])
        air = sample_fine(airways, rx, ry, rz)
        lung = np.maximum(lung, air * (0.08 + min(1.0, 1.15 * depth) * wa))
        if kind == "offset":
            lung = np.where(lung > 0.02, lung + 0.05, lung)  # a constant scanner offset
        vol = gaussian_filter(lung, 0.55)  # the scanner's blur (partial volume)
        vol = vol + RNG.normal(0, NOISE, vol.shape) * (vol > 0.015)  # CT noise inside the chest
        out[e, t] = np.clip(vol, 0, 1)

dst = pathlib.Path("public/data/lungs")
dst.mkdir(parents=True, exist_ok=True)
(dst / "ensemble.u8.gz").write_bytes(gzip.compress(np.round(out * 255).astype(np.uint8).tobytes(), 9))
meta = {
    "M": len(RUNS),
    "T": T,
    "Z": Z,
    "Y": Y,
    "X": X,
    "data_min": 0.0,
    "data_max": 1.0,
    "noise_sigma": NOISE,
    "members": [r[0] for r in RUNS],
    "member_params": [r[1] for r in RUNS],
    "voxel_mm": VOX * 10,
    "data_file": "ensemble.u8.gz",
    "dtype": "uint8",
    "title": "Lungs breathing (synthetic gas CT)",
    "description": (
        "Gas-ventilation CT of one breath per run (synthetic): 0 = no gas, 1 = pure gas. p = breathing rate. "
        "m03 deep, m06 shallow, m07-m09 obstructive (slow, incomplete exhale), m05 starts late, m10 hiccups, "
        "m02 a collapsed patch (right lower lobe), m08 a poorly ventilated patch, m04 a scanner offset."
    ),
}
(dst / "meta.json").write_text(json.dumps(meta, indent=2))
print("wrote", dst, out.shape, "max", float(out.max()), "size", (dst / "ensemble.u8.gz").stat().st_size // 1024, "KB")
