"""Make the synthetic "lungs" ensemble: one patient scanned on the 1st of each month for 10 months (the runs), each
scan a 4D CT of one breath (the time steps). A CT voxel holds the tissue that is there in space: each piece of lung
keeps its own value (tissue, bright vessels, dark airways) and only moves as the lungs breathe. A voxel changes over
time only when the organ moves into or out of it.

Usage:  python scripts/make_lungs.py
Writes: public/data/lungs/meta.json and public/data/lungs/ensemble.u8.gz  (values as bytes, 0..255 = 0..1)

Anatomy (end-expiration reference, centimetres; x = patient left (+) / right (-), y = up, z = front (+)):
  trachea → carina → two main bronchi → a bronchial tree; two lungs (domed apex, diaphragm dome below, the right
  lung bigger, a cardiac notch in the left); a vessel tree from each hilum; a mottled tissue texture.
Breathing: the diaphragm moves down and the chest out (the lungs grow), then back. The lower and back (dependent)
lung moves later.

The disease (the left lung only, a little more every month; the right lung stays healthy):
  a tumour in the left lower lobe grows from a few millimetres to ~5 cm across; the whole left lung shrinks and its
  base pulls up; the left lung moves less when breathing.
The runs (p = the month, 1..10), so every pair of the "TF vs MF combinations" sheet still shows its effect:
  timing law     the patient breathes faster as the months go: the breath peaks earlier → mean/max gap, κ̂, slope over p
  regional lag   the dependent lung lags more in slower breaths                        → κ(x) changes across the lung
  the left lung  shrinks, moves less, the tumour grows                                 → slope over p (change per month)
  depth          m03 a deep breath, m06 a shallow one                                  → how far each scan reaches
  regimes        early months vs late months (healthy vs sick)                         → shape, duration above h
  odd visits     m05 holds the breath before breathing (late), m10 hiccups (two peaks) → flagged runs, ambiguous timing
  noise          CT noise σ = 0.012                                                    → the dead band θ, the peak test
"""

import gzip
import json
import pathlib
import sys

import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates

RNG = np.random.default_rng(7)
X, Y, Z, T = 64, 60, 44, 20  # 5 mm voxels: 32 × 30 × 22 cm
VOX = 0.5  # cm
NOISE = 0.012

# ---------------------------------------------------------------- the runs: one scan a month
#        name  month  breathing rate  depth  kind
RUNS = [
    ("m01", 1, 1.00, 0.80, "usual"),
    ("m02", 2, 1.06, 0.78, "usual"),
    ("m03", 3, 1.10, 1.00, "deep"),
    ("m04", 4, 1.17, 0.74, "usual"),
    ("m05", 5, 1.22, 0.74, "late"),
    ("m06", 6, 1.28, 0.48, "shallow"),
    ("m07", 7, 1.35, 0.68, "usual"),
    ("m08", 8, 1.40, 0.66, "usual"),
    ("m09", 9, 1.47, 0.64, "usual"),
    ("m10", 10, 1.52, 0.66, "hiccup"),
]
TUMOUR = np.array([8.4, -4.2, -3.4])  # left lower lobe, towards the back (reference cm)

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


def run_timing(rate, kind):
    onset = 1.0 + 3.0 * (1.6 - rate) / 0.6 + RNG.normal(0, 0.15)  # the timing law: a faster breath starts earlier
    Ti = 4.4 * 1.3 / rate  # and its inhale is shorter
    Te = 1.35 * Ti
    if kind == "late":
        onset += 4.0  # breath-hold before the breath: breaks the law
    return onset, Ti, Te


# ---------------------------------------------------------------- the tissue: what the scanner sees, fixed to the tissue
# A CT voxel holds what is there in space. Each piece of lung keeps its own value; breathing only moves it.
#   lung tissue 0.55 with a mottled texture, vessels bright (1.0), bronchi dark inside (air), the trachea a tube
WALL = 0.85
tissue_fine = np.where(fine_inside, 0.55 * texture, 0.0)
tissue_fine = np.maximum(tissue_fine, np.where(fine_inside, vessels, 0.0))  # vessels: dense, bright
tissue_fine = tissue_fine * (1 - 0.7 * np.where(fine_inside, airways, 0.0))  # bronchi: air inside
# the trachea and main bronchi outside the lungs: a wall around air
tube = gaussian_filter(np.where(fine_inside, 0.0, airways), 0.8)
tissue_fine = np.maximum(tissue_fine, np.where(fine_inside, 0.0, WALL * np.clip(tube * (1 - airways) * 3, 0, 1)))
tissue_fine = tissue_fine.astype(np.float32)


def sample_ref(field, x, y, z):
    return sample_fine(field, x, y, z)


out = np.zeros((len(RUNS), T, Z, Y, X), np.float32)
vel = np.zeros((len(RUNS), T, 3, Z, Y, X), np.float32)  # tissue velocity (x, y, z), voxels per time step
lump = gaussian_filter(RNG.normal(0, 1, (24, 24, 24)), 3.0)  # the tumour's uneven edge
lump = lump / lump.std()
CXL, CYL, CZL = LUNGS[1]["c"]
for e, (name, month, rate, depth, kind) in enumerate(RUNS):
    onset, Ti, Te = run_timing(rate, kind)
    amp = depth / 0.75  # how far this scan's lungs move (deep 1.33, shallow 0.64)
    sick = (month - 1) / 9  # how far the disease has gone: 0 in month 1, 1 in month 10
    left = 1 / (1 + np.exp(-(GX - 0.4) / 0.8))  # 1 on the left side, 0 on the right (smooth)
    for t in range(T):
        # the local phase of the breath: the lower and back (dependent) lung moves later, more so in slower breaths
        dep = np.clip(0.5 - 0.04 * GZ - 0.03 * GY, 0, 1)
        lag = dep * 2.6 * (1.3 / rate) - 0.8
        def wfield(tt):
            w = waveform(tt - onset - lag, Ti, Te, kind) * amp
            w = w * (1 - 0.55 * sick * left)  # the sick left lung moves less
            return gaussian_filter(w, 1.0)  # tissue moves smoothly

        w = wfield(t)
        # where each voxel's tissue came from (apex and spine fixed; the diaphragm goes down, the chest out)
        sx, sy, sz = 1 + 0.05 * w, 1 + 0.17 * w, 1 + 0.07 * w
        cx = np.where(GX < 0, LUNGS[0]["c"][0], CXL)
        rx = cx + (GX - cx) / sx
        ry = APEX - (APEX - GY) / sy
        rz = -9.0 + (GZ + 9.0) / sz
        # the left lung shrinks a little every month (all over), and its base pulls up
        k = 1 - 0.06 * sick
        ky = k * (1 - 0.04 * sick)
        rx = np.where(GX > 0.4, CXL + (rx - CXL) / k, rx)
        rz = np.where(GX > 0.4, CZL + (rz - CZL) / k, rz)
        ry = np.where(GX > 0.4, APEX - (APEX - ry) / ky, ry)
        vol = sample_ref(tissue_fine, rx, ry, rz)
        # VELOCITY, exact: a piece of tissue at x sits at c + (r - c) * s(t), so it moves at (x - c) / s * ds/dt
        # (per axis; y hangs from the apex). ds/dt from w half a step before and after. cm per step → voxels per step.
        dw = wfield(t + 0.5) - wfield(t - 0.5)
        vel[e, t, 0] = (GX - cx) / sx * 0.05 * dw / VOX
        vel[e, t, 1] = -(APEX - GY) / sy * 0.17 * dw / VOX
        vel[e, t, 2] = (GZ + 9.0) / sz * 0.07 * dw / VOX
        # the tumour: dense tissue, fixed to the lung around it (it moves with the breath), growing every month
        d = np.stack([rx, ry, rz], -1) - TUMOUR
        r = np.linalg.norm(d, axis=-1)
        u = np.clip((d / np.maximum(r[..., None], 1e-6)) * 10 + 12, 0, 23).astype(int)
        edge = (0.35 + 2.3 * sick) * (1 + 0.2 * lump[u[..., 0], u[..., 1], u[..., 2]])
        inside_lung = sample_ref(fine_inside.astype(np.float32), rx, ry, rz) > 0.5
        tumour = np.clip((edge - r) / 0.4 + 0.5, 0, 1) * inside_lung
        vol = np.maximum(vol, 0.92 * tumour)
        vol = gaussian_filter(vol, 0.5)  # the scanner's blur (partial volume)
        vol = vol + RNG.normal(0, NOISE, vol.shape) * (vol > 0.015)  # CT noise in each scan
        out[e, t] = np.clip(vol, 0, 1)

dst = pathlib.Path("public/data/lungs")
dst.mkdir(parents=True, exist_ok=True)
# z slices stored back → front: the viewer (as Unity) puts the data's +z away from the camera, so the front faces it
(dst / "ensemble.u8.gz").write_bytes(gzip.compress(np.round(out[:, :, ::-1] * 255).astype(np.uint8).tobytes(), 9))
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
    "member_params": [float(r[1]) for r in RUNS],
    "voxel_mm": VOX * 10,
    "data_file": "ensemble.u8.gz",
    "dtype": "uint8",
    "title": "Lungs, monthly scans (synthetic CT)",
    "description": (
        "One patient scanned on the 1st of each month (runs m01..m10, p = month); each scan a CT of one breath. "
        "The left lung is sick: a tumour in its lower lobe grows, the lung shrinks and moves less, a little more "
        "every month. The right lung stays healthy. m03 a deep breath, m06 a shallow one, m05 a held breath "
        "(late start), m10 a hiccup."
    ),
}
(dst / "meta.json").write_text(json.dumps(meta, indent=2))
# the velocity, stored like the data (z back → front, so its z part changes sign)
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import make_velocity  # noqa: E402

vel = vel[:, :, :, ::-1]
vel[:, :, 2] *= -1
meta["velocity_method"] = "exact (from the breathing model)"
make_velocity.write(dst, meta, vel, out[:, :, ::-1], 0.04)
print("wrote", dst, out.shape, "max", float(out.max()), "size", (dst / "ensemble.u8.gz").stat().st_size // 1024, "KB")
