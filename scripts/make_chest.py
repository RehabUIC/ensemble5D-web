"""Make the synthetic "chest" ensemble: the same patient and the same monthly breathing scans as the lungs data set,
but the whole chest as a real CT shows it: skin, fat, muscle, bones, lungs, heart, great vessels, upper abdomen and
the scanner couch. Every tissue keeps its own CT value; breathing only moves it.

Usage:  python scripts/make_chest.py
Writes: public/data/chest/meta.json and public/data/chest/ensemble.u8.gz  (values as bytes, 0..255 = 0..1)

Values: a CT number (Hounsfield units) mapped to 0..1:  v = (HU + 1000) / 2000
  air 0 · lung ≈ 0.06–0.10 · fat 0.45 · fluid 0.50 · muscle / blood 0.52–0.53 · liver 0.545 ·
  contrast-filled heart and arteries ≈ 0.60 · cartilage 0.56 · spongy bone 0.62 · dense bone 0.8–0.95
So a value window of about 0.02 … 0.2 keeps only the lungs (and the air in the airways' walls and the stomach).

Anatomy (end-expiration reference, centimetres; x = patient left (+) / right (−), y = up, z = front (+)):
  body: skin, subcutaneous fat (thicker at the sides and back), chest and back muscles;
  bones: spine (vertebral bodies, discs, canal, arches, spinous processes), 12 pairs of ribs with their cartilages,
         sternum, clavicles, shoulder blades;
  chest: the two lungs of the lungs data set (bronchial and vessel trees, mottled tissue, denser at the back),
         trachea, oesophagus, heart (myocardium, four contrast-filled chambers, pericardial fat), aorta, pulmonary
         artery and veins, venae cavae, neck vessels, thyroid, mediastinal fat, the diaphragm;
  upper abdomen: liver, stomach (with its gas bubble), spleen;
  the scanner couch under the patient (it does not move).
Breathing: as the lungs data set — the diaphragm goes down and the lungs grow, the lower and back lung moving later;
  the chest wall moves out and up, the belly out, the liver, stomach and spleen down; the heart follows the
  diaphragm a little; the spine and the couch stay still.
The disease (left side only, a little more every month): the tumour in the left lower lobe grows, the left lung
  shrinks and moves less, and fluid (a pleural effusion) gathers at the back and bottom of the left chest.
The runs are the lungs data set's (m01..m10 = months 1..10, the same breathing rates, depths and odd visits).
"""

import gzip
import json
import pathlib

import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates

RNG = np.random.default_rng(11)
X, Y, Z, T = 62, 54, 50, 20  # 6 mm voxels: 37.2 × 32.4 × 30 cm
VOX = 0.6  # cm
X0, Y0, Z0 = -18.6, -16.2, -17.8  # where the grid starts (cm)
NOISE = 0.006  # 12 HU


def hu(h):
    return (h + 1000.0) / 2000.0


AIR, LUNG, FAT, FLUID, MUSCLE, SKIN = 0.0, hu(-860), hu(-100), hu(10), hu(50), hu(60)
BLOOD, VEIN, VEIN_MIX, MYO = hu(220), hu(160), hu(90), hu(60)
LIVER, SPLEEN, ABDO = hu(90), hu(100), hu(-50)
CARTILAGE, SPONGY, CORTEX, DISC, CORD = hu(120), hu(250), hu(800), hu(90), hu(30)
COUCH, TUMOUR_V, THYROID = hu(220), hu(45), hu(200)

# ---------------------------------------------------------------- the runs (as the lungs data set)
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
TUMOUR = np.array([8.4, -4.2, -3.4])

# ---------------------------------------------------------------- grids: output (6 mm) and reference (3 mm)
F = 2
xs = X0 + (np.arange(X) + 0.5) * VOX
ys = Y0 + (np.arange(Y) + 0.5) * VOX
zs = Z0 + (np.arange(Z) + 0.5) * VOX
GZ, GY, GX = np.meshgrid(zs, ys, xs, indexing="ij")
fx = X0 + (np.arange(X * F) + 0.5) * VOX / F
fy = Y0 + (np.arange(Y * F) + 0.5) * VOX / F
fz = Z0 + (np.arange(Z * F) + 0.5) * VOX / F
FZ, FY, FX = np.meshgrid(fz, fy, fx, indexing="ij")
H = VOX / F  # reference voxel size


def soft(d, width=H):
    """A soft inside mask from a signed distance-like value d (inside < 0)."""
    return np.clip(0.5 - d / width, 0, 1)


def smoothstep(a, b, v):
    t = np.clip((v - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def sigmoid(v):
    return 1 / (1 + np.exp(-v))


def sample(field, x, y, z, order=1):
    c = np.stack([(z - Z0) / H - 0.5, (y - Y0) / H - 0.5, (x - X0) / H - 0.5])
    return map_coordinates(field, c.reshape(3, -1), order=order, mode="nearest").reshape(x.shape)


# ---------------------------------------------------------------- shapes
def ellipsoid(c, r, x=FX, y=FY, z=FZ):
    """Soft mask of an ellipsoid (approximate distance in cm at its edge)."""
    q = np.sqrt(((x - c[0]) / r[0]) ** 2 + ((y - c[1]) / r[1]) ** 2 + ((z - c[2]) / r[2]) ** 2)
    return soft((q - 1) * min(r))


def body_level(y):
    """The body's outline at height y: half width, centre z, front and back half depths."""
    ax = 17.5 - 0.7 * np.clip((-8 - y) / 8, 0, 1)
    zc = -2.3 + 0 * y
    zf = 13.3 - 1.2 * smoothstep(11, 16.5, y)
    zb = 13.3 + 0 * y
    return ax, zc, zf, zb


def body_q(x, y, z, mx=0.0, mzf=0.0, mzb=0.0):
    """Superellipse value of the body shrunk by margins (< 1 inside); the back is flattened by the couch."""
    ax, zc, zf, zb = body_level(y)
    dz = z - zc
    half = np.where(dz > 0, zf - mzf, zb - mzb)
    e = np.where(dz > 0, 2.1, 3.2)
    return np.abs(x / (ax - mx)) ** 2.3 + np.abs(dz / half) ** e


def body_mask(mx=0.0, mzf=0.0, mzb=0.0, x=FX, y=FY, z=FZ):
    q = body_q(x, y, z, mx, mzf, mzb)
    return soft((q ** 0.5 - 1) * 12.0)


CAV_E = 2.5


def cavity_level(y):
    """The rib cage's inside at height y: half width, centre z, front / back half depths (narrower at the top)."""
    top = smoothstep(9.5, 16.5, y)
    return 14.3 * (1 - 0.42 * top), -1.1 + 0 * y, 9.9 * (1 - 0.28 * top), 9.9 * (1 - 0.1 * top)


def cavity_q(x, y, z, m=0.0):
    a, zc, zf, zb = cavity_level(y)
    dz = z - zc
    half = np.where(dz > 0, zf - m, zb - m)
    return np.abs(x / (a - m)) ** CAV_E + np.abs(dz / half) ** CAV_E


def cavity_mask(m=0.0, x=FX, y=FY, z=FZ):
    return soft((cavity_q(x, y, z, m) ** (1 / CAV_E) - 1) * 10.0)


def diaphragm(x, z):
    """Height of the diaphragm (the top of the abdomen) at (x, z): two domes, the right one higher."""
    dr = -8.6 + 2.6 * (1 - ((x + 7.0) / 6.5) ** 2 - (z / 8.5) ** 2)
    dl = -9.6 + 2.6 * (1 - ((x - 7.2) / 6.5) ** 2 - (z / 8.5) ** 2)
    s = sigmoid(x / 1.5)
    return dr * (1 - s) + dl * s


def lung_inside(x, y, z):
    """The lungs of the lungs data set (end-expiration), inside the rib cage."""
    inside = np.zeros(x.shape, bool)
    for cx, cy, cz, rx, ry, rz, dome in [(-7.0, 1.0, -0.6, 6.0, 12.6, 8.6, -8.6), (7.2, 0.6, -0.6, 5.5, 12.2, 8.6, -9.6)]:
        e = np.abs((x - cx) / rx) ** 2.4 + np.abs((y - cy) / ry) ** 2 + np.abs((z - cz) / rz) ** 2.2
        d = dome + 2.6 * (1 - ((x - cx) / 6.5) ** 2 - (z / 8.5) ** 2)
        inside |= (e < 1) & (y > d)
    heart = ((x - 2.6) / 6.2) ** 2 + ((y + 5.6) / 4.6) ** 2 + ((z - 3.2) / 5.6) ** 2 < 1
    spine = ((x / 2.4) ** 2 + ((z + 8.8) / 2.6) ** 2) < 1
    medi = np.abs(x - 0.4) < 1.6
    aorta = ((x - 2.4) / 1.6) ** 2 + ((z + 6.4) / 1.6) ** 2 < 1
    return inside & ~heart & ~spine & ~medi & ~aorta & (cavity_q(x, y, z, 0.25) < 1)


# ---------------------------------------------------------------- tubes and trees on the reference grid
def segment_mask(a, b, r, field=None, value=1.0):
    """Soft mask of a tube from a to b, radius r (cm), max-painted into `field` (a new one if None)."""
    if field is None:
        field = np.zeros(FX.shape, np.float32)
    a, b = np.asarray(a, float), np.asarray(b, float)
    lo = np.minimum(a, b) - r - 1
    hi = np.maximum(a, b) + r + 1
    ix = np.where((fx >= lo[0]) & (fx <= hi[0]))[0]
    iy = np.where((fy >= lo[1]) & (fy <= hi[1]))[0]
    iz = np.where((fz >= lo[2]) & (fz <= hi[2]))[0]
    if not len(ix) or not len(iy) or not len(iz):
        return field
    sub = np.ix_(iz, iy, ix)
    P = np.stack([FX[sub], FY[sub], FZ[sub]], -1)
    ab = b - a
    t = np.clip(((P - a) @ ab) / max(ab @ ab, 1e-9), 0, 1)
    d = np.linalg.norm(P - (a + t[..., None] * ab), axis=-1)
    field[sub] = np.maximum(field[sub], value * soft(d - r))
    return field


def path_mask(points, r, field=None):
    """A tube along a polyline (r may be one radius or one per point)."""
    if field is None:
        field = np.zeros(FX.shape, np.float32)
    rs = np.broadcast_to(np.asarray(r, float), (len(points),))
    for i in range(len(points) - 1):
        segment_mask(points[i], points[i + 1], 0.5 * (rs[i] + rs[i + 1]), field)
    return field


fine_lungs = lung_inside(FX, FY, FZ)


def grow(field, start, direction, length, radius, depth):
    if depth == 0 or radius < 0.1:
        return
    d = direction / np.linalg.norm(direction)
    end = start + d * length
    i = np.clip(((end - [X0, Y0, Z0]) / H).astype(int), 0, [X * F - 1, Y * F - 1, Z * F - 1])
    if not fine_lungs[i[2], i[1], i[0]]:
        end = start + d * length * 0.5
    segment_mask(start, end, radius, field)
    for _ in range(2):
        grow(field, end, d + RNG.normal(0, 0.55, 3), length * 0.78, radius * 0.72, depth - 1)


print("trees …")
airways = np.zeros(FX.shape, np.float32)
lung_vessels = np.zeros(FX.shape, np.float32)
carina = np.array([0.3, 6.0, 1.2])
hila = [np.array([-4.6, 2.6, 0.3]), np.array([4.8, 1.8, 0.1])]
for h, side in zip(hila, (-1, 1)):
    segment_mask(carina, h, 0.7, airways)
    for k in range(5):
        grow(airways, h, np.array([side * 1.0, RNG.uniform(-1.4, 1.2), RNG.uniform(-0.9, 0.9)]), 3.6, 0.48, 4)
    for k in range(12):
        grow(lung_vessels, h + RNG.normal(0, 0.4, 3), np.array([side * 1.0, RNG.uniform(-1.7, 1.4), RNG.uniform(-1.1, 1.1)]), 3.6, 0.5, 6)
segment_mask([0.3, 17.0, 1.8], carina, 0.95, airways)  # trachea
airway_wall = np.clip(gaussian_filter(airways, 1.0) * 1.6, 0, 1)

# ---------------------------------------------------------------- the lung tissue (fixed to the tissue)
texture = gaussian_filter(RNG.normal(0, 1, FX.shape), 2.2)
texture = texture / texture.std()
dependent = np.clip((2.0 - FZ) / 10.0, 0, 1)  # the back of the lung is a little denser (gravity)
lung_tissue = hu(-875 + 70 * dependent + 22 * texture)
lung_tissue = lung_tissue * (1 - lung_vessels) + BLOOD * lung_vessels
lung_tissue = lung_tissue * (1 - airway_wall) + MUSCLE * airway_wall
lung_tissue = lung_tissue * (1 - airways)  # air inside the bronchi
lung_tissue = lung_tissue.astype(np.float32)
lung_soft = gaussian_filter(fine_lungs.astype(np.float32), 0.6)

# ---------------------------------------------------------------- the body, painted in order (later wins)
print("body …")
V = np.zeros(FX.shape, np.float32)
after_lungs = np.zeros(FX.shape, np.float32)  # what is painted over the lungs (organs, bones): the left lung stays under it


def paint(mask, value, over_lungs=True):
    global V, after_lungs
    m = np.clip(mask, 0, 1).astype(np.float32)
    V = V * (1 - m) + np.asarray(value, np.float32) * m
    if over_lungs:
        after_lungs = np.maximum(after_lungs, m)


tex2 = gaussian_filter(RNG.normal(0, 1, FX.shape), 1.5)
tex2 = (tex2 / tex2.std()).astype(np.float32)
body = body_mask()
paint(body, SKIN, False)
paint(body_mask(0.22, 0.22, 0.22), FAT + 0.004 * tex2, False)
inner = body_mask(1.7, 1.2, 1.8)
paint(inner, MUSCLE + 0.003 * tex2, False)
for side in (-1, 1):  # the chest muscles (pectorals) over the upper front ribs
    paint(ellipsoid((side * 8.0, 7.0, 8.6), (6.5, 5.0, 1.9)) * inner, MUSCLE, False)
# the couch: a curved plate under the back; it stays still
couch_top = -15.95 + 0.006 * FX ** 2
couch = soft(FZ - couch_top) * soft((couch_top - 1.1) - FZ) * soft(np.abs(FX) - 18.2)
paint(couch, COUCH, False)

D = diaphragm(FX, FZ)
cav_foot = cavity_mask()  # the rib cage's footprint (the abdomen below has the same one)
thorax = cav_foot * soft(D - FY)  # above the diaphragm
abdomen = cavity_mask(0.0, FX, np.minimum(FY, 8.0), FZ) * soft(FY - (D - 0.45))  # below it
paint(abdomen, ABDO + 0.01 * tex2, False)
paint(cav_foot * soft(FY - D) * soft((D - 0.45) - FY), MUSCLE, False)  # the diaphragm muscle
paint(thorax, FAT + 0.006 * tex2, False)  # mediastinal fat (what is not an organ)

# upper abdomen
paint(abdomen * soft((FX - 3.0) * 0.6), LIVER + 0.004 * tex2, False)  # the liver: the right and middle
stomach = ellipsoid((6.6, -13.6, 1.6), (4.2, 3.4, 4.6)) * abdomen
paint(stomach, MUSCLE, False)
stomach_in = ellipsoid((6.6, -13.6, 1.6), (3.9, 3.1, 4.3)) * abdomen
paint(stomach_in * soft(FY - (-12.1)), FLUID, False)  # fluid below
paint(stomach_in * soft((-12.1) - FY), AIR, False)  # the gas bubble on top
paint(ellipsoid((9.8, -12.0, -6.0), (2.4, 4.0, 3.6)) * abdomen, SPLEEN + 0.004 * tex2, False)

# the lungs: the right one now; the left one per run (it changes); its place first holds fluid
right = (FX < 0.4).astype(np.float32)
paint(lung_soft * (1 - right), FLUID, False)
paint(lung_soft * right, lung_tissue, False)
after_lungs[:] = 0

# heart: pericardial fat, myocardium, four chambers filled with contrast
HC, HR = (2.6, -5.6, 3.2), (6.2, 4.6, 5.6)
paint(ellipsoid(HC, (6.6, 5.0, 6.0)) * soft(D - 0.3 - FY), FAT)
heart = ellipsoid(HC, HR) * soft(D - FY)
paint(heart, MYO + 0.004 * tex2)
for c, r, v in [
    ((4.4, -6.6, 2.2), (2.3, 2.6, 2.4), BLOOD),  # left ventricle (thick wall)
    ((0.9, -5.6, 5.6), (3.0, 2.4, 1.5), BLOOD),  # right ventricle (front)
    ((2.0, -2.8, 0.2), (2.6, 1.6, 1.8), VEIN),  # left atrium (back)
    ((-2.0, -4.4, 2.6), (1.8, 2.2, 2.0), VEIN_MIX),  # right atrium
]:
    paint(ellipsoid(c, r) * heart, v)

# great vessels
aorta = path_mask([(1.2, -2.0, 3.2), (0.8, 3.0, 3.0), (0.6, 6.6, 2.0), (1.6, 7.8, -1.0), (2.4, 7.0, -4.6),
                   (2.5, 4.0, -6.3), (2.3, -4.0, -6.5), (1.8, -10.0, -7.0), (1.2, -17.0, -7.2)],
                  [1.55, 1.55, 1.45, 1.35, 1.25, 1.2, 1.15, 1.1, 1.05])
paint(aorta, BLOOD)
pa = path_mask([(1.6, -3.6, 5.2), (1.2, -0.6, 4.0), (0.9, 1.4, 1.6)], 1.35)
for h in hila:
    path_mask([(0.9, 1.4, 1.6), (h[0] * 0.55, h[1] - 0.1, h[2] + 0.6), h], 0.95, pa)
paint(pa, BLOOD)
veins = np.zeros(FX.shape, np.float32)
for side, hx in ((-1, -4.4), (1, 4.6)):  # pulmonary veins into the left atrium
    path_mask([(hx, -1.2, -0.4), (side * 2.4 + 2.0, -2.4, 0.0)], 0.65, veins)
paint(veins, VEIN)
svc = path_mask([(-2.4, -3.0, 2.4), (-2.6, 3.0, 2.2), (-2.6, 8.4, 2.6)], 1.0)
path_mask([(-2.6, 8.4, 2.6), (-3.4, 17.0, 3.2)], 0.75, svc)  # right jugular
path_mask([(-2.6, 8.4, 2.6), (2.0, 10.0, 3.4), (6.0, 11.6, 3.0), (10.0, 13.5, 1.5)], 0.6, svc)  # left brachiocephalic
paint(svc, VEIN)
paint(path_mask([(-1.6, -17.0, -2.6), (-1.6, -9.0, -1.0), (-2.0, -5.4, 1.8)], 1.1), VEIN_MIX)  # IVC
arteries = path_mask([(0.0, 7.4, 2.0), (-1.4, 9.8, 2.4), (-2.2, 17.0, 2.4)], 0.6)  # brachiocephalic → carotid
path_mask([(1.0, 7.8, 0.8), (1.8, 17.0, 1.8)], 0.45, arteries)  # left carotid
path_mask([(2.0, 7.6, -1.2), (5.0, 11.8, -1.0), (10.0, 13.6, 0.6), (15.0, 14.0, 1.0)], 0.5, arteries)  # left subclavian
path_mask([(-1.6, 10.6, 2.4), (-6.0, 12.4, 1.0), (-15.0, 13.6, 1.0)], 0.5, arteries)  # right subclavian
paint(arteries, BLOOD)
for side in (-1, 1):
    paint(ellipsoid((side * 1.9, 15.4, 2.7), (1.3, 1.8, 1.1)), THYROID)

# trachea and oesophagus
trachea = segment_mask([0.3, 17.0, 1.8], carina, 1.2)
paint(trachea, CARTILAGE)
paint(segment_mask([0.3, 17.0, 1.8], carina, 0.9), AIR)
for h in hila:
    paint(segment_mask(carina, h, 0.55), AIR)
eso = path_mask([(0.6, 17.0, -1.2), (0.8, 6.0, -3.6), (1.2, -3.0, -4.4), (2.2, -8.6, -3.0), (5.0, -11.4, 0.4)], 0.85)
paint(eso, MUSCLE)
paint(path_mask([(0.6, 17.0, -1.2), (0.8, 6.0, -3.6), (1.2, -3.0, -4.4)], 0.22), AIR)

# ---------------------------------------------------------------- bones
print("bones …")
bone = np.zeros(FX.shape, np.float32)  # dense bone (cortex)
spongy = np.zeros(FX.shape, np.float32)
cart = np.zeros(FX.shape, np.float32)
# spine: vertebral bodies with discs, canal, arches and spinous processes
VB_C, VB_R = (0.0, -8.6), (2.0, 1.9)
period = 2.45
phase = np.mod(FY + 0.3, period)
vb = soft((np.sqrt((FX / VB_R[0]) ** 2 + ((FZ - VB_C[1]) / VB_R[1]) ** 2) - 1) * 1.9)
is_disc = soft(phase - 0.45)
paint(vb * is_disc, DISC)
paint(vb * (1 - is_disc), SPONGY + 0.006 * tex2)
rim = vb * (1 - soft((np.sqrt((FX / (VB_R[0] - 0.35)) ** 2 + ((FZ - VB_C[1]) / (VB_R[1] - 0.35)) ** 2) - 1) * 1.6))
paint(rim * (1 - is_disc), CORTEX)
canal_r = np.sqrt(FX ** 2 + (FZ + 11.7) ** 2)
arch = soft(canal_r - 1.75) * (1 - soft(canal_r - 0.95)) * soft(FZ + 10.4)
paint(arch * soft(phase - 1.9), CORTEX)
paint(soft(canal_r - 0.95), CORD)
for k in range(-6, 8):
    y0 = -0.3 + k * period + 1.4
    segment_mask([0, y0, -12.6], [0, y0 - 1.6, -14.4], 0.45, bone)  # spinous process
    for side in (-1, 1):
        segment_mask([side * 0.9, y0, -11.4], [side * 3.4, y0 + 0.2, -11.6], 0.45, bone)  # transverse processes
# ribs: 12 pairs following the rib cage, the front lower than the back, cartilage to the sternum
for i in range(12):
    yp = 13.6 - 2.25 * i
    drop = [4.5, 6.5, 8.0, 9.0, 9.8, 10.0, 10.0, 9.6, 9.0, 8.0, 5.5, 4.0][i]  # the rib runs down as it goes round
    end = [3.05, 3.0, 2.98, 2.97, 2.96, 2.95, 2.94, 2.8, 2.55, 2.3, 1.75, 1.35][i]
    bone_end = [2.65, 2.55, 2.5, 2.45, 2.4, 2.35, 2.3, 2.2, 2.1, 2.05, 9, 9][i]
    for side in (-1, 1):
        pts, kinds = [], []
        for phi in np.linspace(0.12, end, 60):
            # down steeply from the spine, flatter at the front; the cartilage turns up to the sternum
            be = min(bone_end, end)
            y = yp - drop * np.sin(0.5 * np.pi * min(phi / be, 1.0)) + 1.6 * max(phi - be, 0) / max(end - be, 0.1)
            a, zc, zf, zb = [float(v) for v in cavity_level(np.array(y))]
            b = zb if np.cos(phi) > 0 else zf
            dx, dz = np.sin(phi), -np.cos(phi)
            r = (np.abs(dx / a) ** CAV_E + np.abs(dz / b) ** CAV_E) ** (-1 / CAV_E) + 0.55
            p = (side * r * dx, y, zc + r * dz)
            if abs(p[0]) < 2.1 and phi > 1.6:
                break
            pts.append(p)
            kinds.append(phi < bone_end)
        head = (side * 2.0, yp + 0.2, -9.6)
        segment_mask(head, pts[0], 0.45, bone)
        for j in range(len(pts) - 1):
            segment_mask(pts[j], pts[j + 1], 0.5 if kinds[j] else 0.45, bone if kinds[j] else cart)
# sternum (manubrium, body, xiphoid), clavicles, shoulder blades
for y_top, y_bot, half in [(13.0, 9.2, 2.6), (9.2, -4.0, 1.7), (-4.0, -6.0, 0.8)]:
    yy = soft(FY - y_top) * soft(y_bot - FY)
    st = yy * soft(np.abs(FX) - half) * soft(np.abs(FZ - 9.45) - 0.6)
    spongy = np.maximum(spongy, st)
    bone = np.maximum(bone, st * (1 - soft(np.abs(FX) - (half - 0.35)) * soft(np.abs(FZ - 9.45) - 0.3)))
for side in (-1, 1):
    path_mask([(side * 2.4, 12.9, 9.6), (side * 7.0, 13.8, 8.6), (side * 12.0, 15.2, 5.0), (side * 15.0, 15.6, 2.0)], 0.65, bone)
    # shoulder blade: a curved plate behind the upper back ribs, wider at the top
    a_s = cavity_level(FY)[0] + 1.6
    ang = np.arctan2(side * FX, -(FZ + 1.1))
    rr = np.sqrt((FX / a_s) ** 2 + ((FZ + 1.1) / (cavity_level(FY)[3] + 1.6)) ** 2)
    width = 0.1 + 0.26 * smoothstep(1.0, 12.5, FY)
    plate = soft(np.abs(rr - 1.0) * 12 - 0.3) * soft((np.abs(ang - 0.72) - width) * 10) * soft(FY - 13.0) * soft(0.5 - FY)
    plate = plate * (np.sign(FX) == side)
    bone = np.maximum(bone, plate)
paint(cart, CARTILAGE)
paint(spongy, SPONGY + 0.006 * tex2)
paint(bone * (1 - spongy * 0.6), CORTEX)
paint(bone * spongy * 0.6, hu(450))

body_ref = np.maximum(body, couch).astype(np.float32)
V_base = V.copy()
after_base = after_lungs.copy()

# ---------------------------------------------------------------- per run: the left lung, the fluid, the tumour
lump = gaussian_filter(RNG.normal(0, 1, (24, 24, 24)), 3.0)
lump = lump / lump.std()
CXL, CYL, CZL = 7.2, 0.6, -0.6
APEX = 13.4
left_fine = (FX >= 0.4) & fine_lungs


def run_reference(sick):
    """The reference volume of one month: the left lung shrunk, fluid at its back and bottom, the tumour grown."""
    k = 1 - 0.06 * sick
    ky = k * (1 - 0.04 * sick)
    px = CXL + (FX - CXL) / k  # where this point of the sick lung came from in the healthy lung
    pz = CZL + (FZ - CZL) / k
    py = APEX - (APEX - FY) / ky
    inside = (sample(lung_soft, px, py, pz) * sample(left_fine.astype(np.float32), px, py, pz)) * (FX >= 0.4)
    tissue = sample(lung_tissue, px, py, pz)
    free = 1 - after_base
    vol = V_base * (1 - inside * free) + tissue * inside * free
    # fluid gathers at the back and the bottom of the left chest, higher every month
    level = diaphragm(FX, FZ) + 2.8 * sick * np.clip(0.6 - FZ / 14.0, 0, 1.3)
    fluid = inside * free * soft(FY - level, 0.5) * (sick > 0)
    vol = vol * (1 - fluid) + FLUID * fluid
    # the tumour: soft tissue, fixed to the lung (it moves and shrinks with it)
    d = np.stack([px, py, pz], -1) - TUMOUR
    r = np.linalg.norm(d, axis=-1)
    u = np.clip((d / np.maximum(r[..., None], 1e-6)) * 10 + 12, 0, 23).astype(int)
    edge = (0.35 + 2.3 * sick) * (1 + 0.2 * lump[u[..., 0], u[..., 1], u[..., 2]])
    tum = np.clip((edge - r) / 0.4 + 0.5, 0, 1) * inside * free
    vol = vol * (1 - tum) + (TUMOUR_V + 0.004 * tex2) * tum
    return vol.astype(np.float32)


# ---------------------------------------------------------------- one breath (as the lungs data set)
def waveform(s, Ti, Te, kind):
    w = np.zeros_like(s, dtype=float)
    up = (s >= 0) & (s < Ti)
    w[up] = 0.5 * (1 - np.cos(np.pi * s[up] / Ti))
    down = s >= Ti
    se = s[down] - Ti
    w[down] = 0.5 * (1 + np.cos(np.pi * np.minimum(se / Te, 1)))
    if kind == "hiccup":
        w += 0.55 * np.exp(-(((s - (Ti + 4.0)) / 1.1) ** 2))
    return w


def run_timing(rate, kind):
    onset = 1.0 + 3.0 * (1.6 - rate) / 0.6 + RNG.normal(0, 0.15)
    Ti = 4.4 * 1.3 / rate
    Te = 1.35 * Ti
    if kind == "late":
        onset += 4.0
    return onset, Ti, Te


lung_ref_soft = gaussian_filter(fine_lungs.astype(np.float32), 1.0)
heart_soft = gaussian_filter(ellipsoid(HC, (6.6, 5.0, 6.0), GX, GY, GZ), 0.8)
foot_out = cavity_mask(0.0, GX, np.minimum(GY, 8.0), GZ)
spine_w = np.clip((np.sqrt(GX ** 2 + (GZ + 9.5) ** 2) - 2.5) / 4.0, 0, 1)  # the spine and the back stay still


def reference_points(w):
    """Where each voxel's tissue was at end-expiration, for the local breath depth w (backward map)."""
    sx, sy, sz = 1 + 0.05 * w, 1 + 0.17 * w, 1 + 0.07 * w
    # the lungs (as the lungs data set): the apex and the spine fixed, the base down, the chest out
    cx = np.where(GX < 0, -7.0, CXL)
    lx = cx + (GX - cx) / sx
    ly = APEX - (APEX - GY) / sy
    lz = np.where(GZ > -9.0, -9.0 + (GZ + 9.0) / sz, GZ)
    L = sample(lung_ref_soft, lx, ly, lz)
    # the chest wall: out to the front and the sides, a little up
    wx = GX / (1 + 0.035 * w)
    wz = np.where(GZ > -9.0, -9.0 + (GZ + 9.0) / sz, GZ)
    wy = GY - 0.3 * w
    # below the diaphragm: down as far as the diaphragm goes there (less lower down), the belly out
    Dd = diaphragm(GX, GZ)
    down = (APEX - Dd) * (1 - 1 / sy)
    depth_below = np.clip(Dd - GY, 0, None)
    ay = GY + down * np.exp(-depth_below / 9.0) * foot_out
    az = np.where(GZ > -6.0, GZ - 0.9 * w * np.clip((GZ + 6.0) / 15.0, 0, 1), GZ)
    A = sigmoid((Dd - GY) / 0.6)
    # the heart rides on the diaphragm a little
    hy = GY + 0.45 * (APEX - (-9.0)) * (1 - 1 / sy)
    Hs = np.clip(heart_soft * 1.2, 0, 1)
    ox = A * GX + (1 - A) * (Hs * GX + (1 - Hs) * wx)
    oy = A * ay + (1 - A) * (Hs * hy + (1 - Hs) * wy)
    oz = A * az + (1 - A) * (Hs * GZ + (1 - Hs) * wz)
    rx = L * lx + (1 - L) * ox
    ry = L * ly + (1 - L) * oy
    rz = L * lz + (1 - L) * oz
    # the spine and the couch do not move
    still = (1 - spine_w) * (1 - L) + (GZ < -15.6)
    still = np.clip(still, 0, 1)
    return (rx * (1 - still) + GX * still, ry * (1 - still) + GY * still, rz * (1 - still) + GZ * still)


out = np.zeros((len(RUNS), T, Z, Y, X), np.uint8)
for e, (name, month, rate, depth, kind) in enumerate(RUNS):
    sick = (month - 1) / 9
    ref = run_reference(sick)
    onset, Ti, Te = run_timing(rate, kind)
    amp = depth / 0.75
    left = sigmoid((GX - 0.4) / 0.8)
    for t in range(T):
        dep = np.clip(0.5 - 0.04 * GZ - 0.03 * GY, 0, 1)
        lag = dep * 2.6 * (1.3 / rate) - 0.8
        w = waveform(t - onset - lag, Ti, Te, kind) * amp
        w = w * (1 - 0.55 * sick * left)
        w = gaussian_filter(w, 1.0)
        rx, ry, rz = reference_points(w)
        vol = sample(ref, rx, ry, rz)
        inside = sample(body_ref, rx, ry, rz)
        vol = gaussian_filter(vol, 0.45)  # the scanner's blur
        vol = vol + RNG.normal(0, NOISE, vol.shape) * (inside > 0.5)
        out[e, t] = np.round(np.clip(vol, 0, 1) * 255).astype(np.uint8)
    print("run", name, "done")

dst = pathlib.Path("public/data/chest")
dst.mkdir(parents=True, exist_ok=True)
# z slices stored back → front: the viewer (as Unity) puts the data's +z away from the camera, so the front faces it
(dst / "ensemble.u8.gz").write_bytes(gzip.compress(np.ascontiguousarray(out[:, :, ::-1]).tobytes(), 9))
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
    "title": "Chest, monthly scans (synthetic CT)",
    "description": (
        "The whole chest of the lungs data set's patient, one breath per monthly scan (runs m01..m10, p = month). "
        "Values are CT numbers: v = (HU + 1000) / 2000 — air 0, lung ≈ 0.06–0.10, fat 0.45, fluid 0.50, "
        "muscle 0.52, liver 0.55, contrast-filled heart and arteries ≈ 0.60, bone 0.62–0.95. "
        "A value window of about 0.02 … 0.2 keeps only the lungs. The left lung is sick: its tumour grows, it "
        "shrinks and moves less, and fluid gathers at the bottom of the left chest, a little more every month."
    ),
}
(dst / "meta.json").write_text(json.dumps(meta, indent=2))
print("wrote", dst, out.shape, "size", (dst / "ensemble.u8.gz").stat().st_size // 1024, "KB")
