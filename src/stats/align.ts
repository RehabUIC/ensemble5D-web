// align.ts — rigid alignment of the runs of a CT ensemble (3 shifts + 3 turns per run), ported from the Unity
// viewer's EnsembleAlign.cs. The first frame (time 0) of every run is matched to the first frame of run 1 on the BONE
// only (bone does not move when the patient breathes; the bed height and tilt move the whole body, bone included).
// The same move is then applied to every time step of that run.
// Data layout: index = (((run * T + time) * Z + z) * Y + y) * X + x.

export interface AlignResult {
  M: number;
  /** size of one voxel in mm (1 = unknown: then shifts are in voxels) */
  voxelMm: number;
  seconds: number;
  /** why nothing was aligned ('' = fine) */
  note: string;
  /** 3 per run: x, y, z in voxels (the map reference → run: q = R p + shift) */
  shift: Float32Array;
  /** 3 per run: radians about x, y, z */
  turn: Float32Array;
  /** bone overlap with the reference, 0..1 */
  diceBefore: Float32Array;
  diceAfter: Float32Array;
}

/** (200 HU + 1000) / 1400: bone on the viewer's CT scale */
const BONE_LEVEL = 0.857;

/** One frame's values: read(i) for i in 0 … X·Y·Z − 1. */
export type Frame = (i: number) => number;

interface Grid {
  dx: number;
  dy: number;
  dz: number;
}

// ---------------------------------------------------------------- masks
/** The bone fraction of each f×f×f block, blurred a little so the cost has a slope. */
function mask(
  frame: Frame,
  X: number,
  Y: number,
  Z: number,
  f: number,
): { m: Float32Array } & Grid {
  const dx = Math.ceil(X / f);
  const dy = Math.ceil(Y / f);
  const dz = Math.ceil(Z / f);
  let s: Float32Array = new Float32Array(dx * dy * dz);
  const c = new Float32Array(s.length);
  for (let z = 0; z < Z; z++)
    for (let y = 0; y < Y; y++) {
      const row = (z * Y + y) * X;
      const jr = (Math.floor(z / f) * dy + Math.floor(y / f)) * dx;
      for (let x = 0; x < X; x++) {
        const j = jr + Math.floor(x / f);
        c[j] += 1;
        if (frame(row + x) >= BONE_LEVEL) s[j] += 1;
      }
    }
  for (let i = 0; i < s.length; i++) s[i] /= c[i];
  s = blurAxis(s, dx, dy, dz, 0);
  s = blurAxis(s, dx, dy, dz, 1);
  s = blurAxis(s, dx, dy, dz, 2);
  return { m: s, dx, dy, dz };
}

function blurAxis(a: Float32Array, dx: number, dy: number, dz: number, axis: number): Float32Array {
  const o = new Float32Array(a.length);
  const stride = axis === 0 ? 1 : axis === 1 ? dx : dx * dy;
  const len = axis === 0 ? dx : axis === 1 ? dy : dz;
  for (let z = 0; z < dz; z++)
    for (let y = 0; y < dy; y++)
      for (let x = 0; x < dx; x++) {
        const i = (z * dy + y) * dx + x;
        const pos = axis === 0 ? x : axis === 1 ? y : z;
        let sum = 0;
        let n = 0;
        for (let k = -1; k <= 1; k++) {
          const q = pos + k;
          if (q < 0 || q >= len) continue;
          sum += a[i + k * stride];
          n++;
        }
        o[i] = sum / n;
      }
  return o;
}

function samp(a: Float32Array, g: Grid, x: number, y: number, z: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const z0 = Math.floor(z);
  const fx = x - x0;
  const fy = y - y0;
  const fz = z - z0;
  let r = 0;
  for (let k = 0; k < 2; k++) {
    const zz = z0 + k;
    if (zz < 0 || zz >= g.dz) continue;
    const wz = k === 0 ? 1 - fz : fz;
    for (let j = 0; j < 2; j++) {
      const yy = y0 + j;
      if (yy < 0 || yy >= g.dy) continue;
      const wy = j === 0 ? 1 - fy : fy;
      for (let i = 0; i < 2; i++) {
        const xx = x0 + i;
        if (xx < 0 || xx >= g.dx) continue;
        r += a[(zz * g.dy + yy) * g.dx + xx] * (i === 0 ? 1 - fx : fx) * wy * wz;
      }
    }
  }
  return r;
}

/** R = Rz · Ry · Rx (row-major 3 × 3) */
function rot(rx: number, ry: number, rz: number, r: Float64Array): void {
  const sx = Math.sin(rx);
  const cx = Math.cos(rx);
  const sy = Math.sin(ry);
  const cy = Math.cos(ry);
  const sz = Math.sin(rz);
  const cz = Math.cos(rz);
  r[0] = cz * cy;
  r[1] = cz * sy * sx - sz * cx;
  r[2] = cz * sy * cx + sz * sx;
  r[3] = sz * cy;
  r[4] = sz * sy * sx + cz * cx;
  r[5] = sz * sy * cx - cz * sx;
  r[6] = -sy;
  r[7] = cy * sx;
  r[8] = cy * cx;
}

/** The reference's bone voxels of one level (positions relative to the volume centre, in full-grid voxels). */
interface BoneSet extends Grid {
  f: number;
  h: number;
  n: number;
  px: Float32Array;
  py: Float32Array;
  pz: Float32Array;
  rv: Float32Array;
}

function makeSet(m: Float32Array, g: Grid, f: number, C: number[]): BoneSet {
  const h = (f - 1) * 0.5;
  let n = 0;
  for (let i = 0; i < m.length; i++) if (m[i] > 0.02) n++;
  const s: BoneSet = {
    ...g,
    f,
    h,
    n,
    px: new Float32Array(n),
    py: new Float32Array(n),
    pz: new Float32Array(n),
    rv: new Float32Array(n),
  };
  let k = 0;
  for (let z = 0; z < g.dz; z++)
    for (let y = 0; y < g.dy; y++)
      for (let x = 0; x < g.dx; x++) {
        const i = (z * g.dy + y) * g.dx + x;
        if (m[i] <= 0.02) continue;
        s.px[k] = f * x + h - C[0];
        s.py[k] = f * y + h - C[1];
        s.pz[k] = f * z + h - C[2];
        s.rv[k] = m[i];
        k++;
      }
  return s;
}

const R = new Float64Array(9);

function cost(s: BoneSet, mov: Float32Array, p: number[], C: number[]): number {
  rot(p[3], p[4], p[5], R);
  const inv = 1 / s.f;
  const ox = C[0] - s.h;
  const oy = C[1] - s.h;
  const oz = C[2] - s.h;
  let sum = 0;
  for (let i = 0; i < s.n; i++) {
    const x = s.px[i];
    const y = s.py[i];
    const z = s.pz[i];
    const qx = R[0] * x + R[1] * y + R[2] * z + p[0];
    const qy = R[3] * x + R[4] * y + R[5] * z + p[1];
    const qz = R[6] * x + R[7] * y + R[8] * z + p[2];
    const m = samp(mov, s, (qx + ox) * inv, (qy + oy) * inv, (qz + oz) * inv);
    const d = s.rv[i] - m;
    sum += d * d;
  }
  return sum;
}

/** Coordinate search: try each parameter up and down, keep what lowers the cost, halve the steps. */
function optimize(
  s: BoneSet,
  mov: Float32Array,
  p: number[],
  C: number[],
  ts: number,
  rs: number,
  tMin: number,
  rMin: number,
): void {
  let best = cost(s, mov, p, C);
  while (ts >= tMin || rs >= rMin) {
    for (let sweep = 0; sweep < 30; sweep++) {
      let improved = false;
      for (let k = 0; k < 6; k++) {
        const step = k < 3 ? ts : rs;
        if (step < (k < 3 ? tMin : rMin)) continue;
        for (let sign = -1; sign <= 1; sign += 2) {
          p[k] += sign * step;
          const c = cost(s, mov, p, C);
          if (c < best * 0.99999) {
            best = c;
            improved = true;
            break;
          }
          p[k] -= sign * step;
        }
      }
      if (!improved) break;
    }
    ts *= 0.5;
    rs *= 0.5;
  }
}

function dice(
  refM: Float32Array,
  mov: Float32Array,
  g: Grid,
  f: number,
  p: number[],
  C: number[],
): number {
  rot(p[3], p[4], p[5], R);
  const h = (f - 1) * 0.5;
  const inv = 1 / f;
  let inter = 0;
  let sa = 0;
  let sb = 0;
  for (let z = 0; z < g.dz; z++)
    for (let y = 0; y < g.dy; y++)
      for (let x = 0; x < g.dx; x++) {
        const px = f * x + h - C[0];
        const py = f * y + h - C[1];
        const pz = f * z + h - C[2];
        const qx = R[0] * px + R[1] * py + R[2] * pz + p[0];
        const qy = R[3] * px + R[4] * py + R[5] * pz + p[1];
        const qz = R[6] * px + R[7] * py + R[8] * pz + p[2];
        const m = samp(mov, g, (qx + C[0] - h) * inv, (qy + C[1] - h) * inv, (qz + C[2] - h) * inv);
        const a = refM[(z * g.dy + y) * g.dx + x] > 0.3;
        const b = m > 0.3;
        if (a) sa++;
        if (b) sb++;
        if (a && b) inter++;
      }
  return sa + sb > 0 ? (2 * inter) / (sa + sb) : 0;
}

// ---------------------------------------------------------------- registration
/** Finds every run's move. first(e) reads the first frame (time 0) of run e. */
export function register(
  first: (e: number) => Frame,
  M: number,
  X: number,
  Y: number,
  Z: number,
  voxelMm: number,
  centre?: number[],
): AlignResult {
  const t0 = performance.now();
  // the turns are about the volume's centre (or the given point, e.g. the uncropped volume's centre)
  const C = centre ?? [(X - 1) * 0.5, (Y - 1) * 0.5, (Z - 1) * 0.5];
  const res: AlignResult = {
    M,
    voxelMm: voxelMm > 0 ? voxelMm : 1,
    seconds: 0,
    note: '',
    shift: new Float32Array(3 * M),
    turn: new Float32Array(3 * M),
    diceBefore: new Float32Array(M),
    diceAfter: new Float32Array(M),
  };
  const fs = [4, 2];
  const refMask = fs.map((f) => mask(first(0), X, Y, Z, f));
  const refSet = refMask.map((r, l) => makeSet(r.m, r, fs[l], C));
  if (refSet[0].n < 50) {
    res.note = 'no bone found in run 1, nothing to align on';
    res.seconds = (performance.now() - t0) / 1000;
    return res;
  }
  res.diceBefore[0] = res.diceAfter[0] = 1;
  for (let e = 1; e < M; e++) {
    const p = [0, 0, 0, 0, 0, 0];
    let mov = refMask[1].m;
    for (let l = 0; l < 2; l++) {
      mov = mask(first(e), X, Y, Z, fs[l]).m;
      if (l === 0) optimize(refSet[0], mov, p, C, 12, 0.06, 3, 0.015);
      else optimize(refSet[1], mov, p, C, 3, 0.015, 0.25, 0.002);
    }
    res.diceBefore[e] = dice(refMask[1].m, mov, refMask[1], 2, [0, 0, 0, 0, 0, 0], C);
    res.diceAfter[e] = dice(refMask[1].m, mov, refMask[1], 2, p, C);
    for (let k = 0; k < 3; k++) {
      res.shift[3 * e + k] = p[k];
      res.turn[3 * e + k] = p[3 + k];
    }
  }
  res.seconds = (performance.now() - t0) / 1000;
  return res;
}

// ---------------------------------------------------------------- resampling (every time step of every run, once)
/** dst ← the runs moved by res (run 1 and unmoved runs copied); src(i) reads the original values. */
export function resample(
  src: (i: number) => number,
  dst: Float32Array,
  M: number,
  T: number,
  X: number,
  Y: number,
  Z: number,
  res: AlignResult,
  centre?: number[],
): void {
  const N3 = X * Y * Z;
  const [Cx, Cy, Cz] = centre ?? [(X - 1) * 0.5, (Y - 1) * 0.5, (Z - 1) * 0.5];
  const r = new Float64Array(9);
  const idx = new Int32Array(8);
  const w = new Float32Array(8);
  for (let e = 0; e < M; e++) {
    const baseRun = e * T * N3;
    const s = res.shift;
    const q = res.turn;
    const identity =
      e === 0 ||
      (s[3 * e] === 0 &&
        s[3 * e + 1] === 0 &&
        s[3 * e + 2] === 0 &&
        q[3 * e] === 0 &&
        q[3 * e + 1] === 0 &&
        q[3 * e + 2] === 0);
    if (identity) {
      for (let i = baseRun; i < baseRun + T * N3; i++) dst[i] = src(i);
      continue;
    }
    const tx = s[3 * e];
    const ty = s[3 * e + 1];
    const tz = s[3 * e + 2];
    rot(q[3 * e], q[3 * e + 1], q[3 * e + 2], r);
    for (let z = 0; z < Z; z++)
      for (let y = 0; y < Y; y++)
        for (let x = 0; x < X; x++) {
          const px = x - Cx;
          const py = y - Cy;
          const pz = z - Cz;
          const qx = r[0] * px + r[1] * py + r[2] * pz + tx + Cx;
          const qy = r[3] * px + r[4] * py + r[5] * pz + ty + Cy;
          const qz = r[6] * px + r[7] * py + r[8] * pz + tz + Cz;
          const x0 = Math.floor(qx);
          const y0 = Math.floor(qy);
          const z0 = Math.floor(qz);
          const fx = qx - x0;
          const fy = qy - y0;
          const fz = qz - z0;
          let n = 0;
          for (let k = 0; k < 2; k++)
            for (let j = 0; j < 2; j++)
              for (let i = 0; i < 2; i++) {
                const xx = x0 + i;
                const yy = y0 + j;
                const zz = z0 + k;
                if (xx < 0 || xx >= X || yy < 0 || yy >= Y || zz < 0 || zz >= Z) continue; // outside the scan: air
                idx[n] = (zz * Y + yy) * X + xx;
                w[n] = (i === 0 ? 1 - fx : fx) * (j === 0 ? 1 - fy : fy) * (k === 0 ? 1 - fz : fz);
                n++;
              }
          const o = (z * Y + y) * X + x;
          for (let t = 0; t < T; t++) {
            const b = baseRun + t * N3;
            let v = 0;
            for (let c = 0; c < n; c++) v += src(b + idx[c]) * w[c];
            dst[b + o] = v;
          }
        }
  }
}

/** The move of every run in words (as the Unity viewer's report). */
export function alignReport(r: AlignResult, runNames: string[], hasMm: boolean): string {
  if (r.note) return r.note;
  const u = hasMm ? 'mm' : 'voxels';
  const s = r.voxelMm;
  const d = -180 / Math.PI;
  const f = (v: number) => v.toFixed(1);
  const lines = [
    'Reference: run 1, first frame. Move applied to each run:',
    `shift x / y / z = left-right / up / front-back (${u})`,
    'turn about x / y / z (degrees)',
  ];
  for (let e = 0; e < r.M; e++) {
    if (e === 0) {
      lines.push(`${runNames[e]}  (reference)`);
      continue;
    }
    lines.push(
      `${runNames[e]}  bone overlap ${Math.round(r.diceBefore[e] * 100)} % → ${Math.round(r.diceAfter[e] * 100)} %`,
    );
    lines.push(
      `   shift ${f(-r.shift[3 * e] * s)} / ${f(-r.shift[3 * e + 1] * s)} / ${f(-r.shift[3 * e + 2] * s)}` +
        `   turn ${f(r.turn[3 * e] * d)} / ${f(r.turn[3 * e + 1] * d)} / ${f(r.turn[3 * e + 2] * d)}`,
    );
  }
  lines.push(`computed in ${r.seconds.toFixed(1)} s`);
  return lines.join('\n');
}

/**
 * Run e's alignment as a map: `toSource` gives where an aligned voxel's content came from (as resample reads it),
 * `toAligned` turns a vector of the data as scanned into the aligned frame. Null when run e is not moved.
 */
export function alignMap(
  res: AlignResult,
  e: number,
  X: number,
  Y: number,
  Z: number,
  centre?: number[],
): {
  toSource: (x: number, y: number, z: number) => [number, number, number];
  toAligned: (vx: number, vy: number, vz: number) => [number, number, number];
} | null {
  const s = res.shift;
  const q = res.turn;
  if (e === 0 || [0, 1, 2].every((k) => s[3 * e + k] === 0 && q[3 * e + k] === 0)) return null;
  const [Cx, Cy, Cz] = centre ?? [(X - 1) * 0.5, (Y - 1) * 0.5, (Z - 1) * 0.5];
  const r = new Float64Array(9);
  rot(q[3 * e], q[3 * e + 1], q[3 * e + 2], r);
  const [tx, ty, tz] = [s[3 * e], s[3 * e + 1], s[3 * e + 2]];
  return {
    toSource: (x, y, z) => {
      const px = x - Cx;
      const py = y - Cy;
      const pz = z - Cz;
      return [
        r[0] * px + r[1] * py + r[2] * pz + tx + Cx,
        r[3] * px + r[4] * py + r[5] * pz + ty + Cy,
        r[6] * px + r[7] * py + r[8] * pz + tz + Cz,
      ];
    },
    // source = R · aligned, so a source vector in the aligned frame is Rᵀ · v
    toAligned: (vx, vy, vz) => [
      r[0] * vx + r[3] * vy + r[6] * vz,
      r[1] * vx + r[4] * vy + r[7] * vz,
      r[2] * vx + r[5] * vy + r[8] * vz,
    ],
  };
}
