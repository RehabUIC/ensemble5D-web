// ensemble.ts — the dataset in memory: sizes, run names and all values in one array.
// Layout (the same as the Unity viewer): index = (((run * T + time) * Z + z) * Y + y) * X + x.

/** meta.json as written by scripts/convert_dataset.py */
export interface EnsembleMeta {
  M: number; // runs
  T: number; // time steps
  X: number;
  Y: number;
  Z: number;
  data_min: number;
  data_max: number;
  noise_sigma?: number;
  members?: string[];
  member_params?: number[];
  hu_offset?: number;
  hu_scale?: number;
  voxel_mm?: number;
  data_file: string;
  /** "uint8": the values are bytes (0..255 = data_min..data_max); otherwise float32 */
  dtype?: 'float32' | 'uint8';
  title?: string;
  description?: string;
  /** settings the data set opens with (any of the viewer's settings, e.g. the value window) */
  view?: Record<string, unknown>;
  /** the point the alignment turns about, in voxels (default: the volume's centre) */
  align_centre?: number[];
  /** the tissue's velocity (scripts/make_velocity.py): speed of every voxel + 3D velocity on a coarse grid */
  velocity?: VelocityMeta;
}

export interface VelocityMeta {
  /** speed of every voxel, bytes: byte / 255 * speed_max */
  file: string;
  /** the fastest speed (99.5 %), voxels per time step */
  speed_max: number;
  units: string;
  /** 3 signed bytes (x, y, z) per grid point: byte / 127 * speed_max */
  flow_file: string;
  /** a grid point every `stride` voxels, starting at voxel `first` */
  stride: number;
  first: number;
  /** grid points along x, y, z */
  grid: [number, number, number];
  /** "exact (…)" or "estimated (optical flow)" */
  method: string;
}

/** What the values are read from when they are (re)built: bytes and their scale. Null = the data as loaded. */
export interface ValueSource {
  bytes: Uint8Array;
  lo: number;
  k: number;
}

export interface Ensemble {
  meta: EnsembleMeta;
  M: number;
  T: number;
  X: number;
  Y: number;
  Z: number;
  /** voxels in one volume (X * Y * Z) */
  N3: number;
  /** every value: M * T volumes of N3 values */
  data: Float32Array;
  /** run names ("m01" …) */
  runNames: string[];
  /** run parameter p (e.g. speed), used by the slope and the δ timing law */
  params: number[];
  /** the values as loaded, as bytes (uint8 data sets): what the alignment starts from and goes back to */
  raw8?: Uint8Array;
  /** Value means: Velocity — the speed bytes the values are built from instead (null: the data as loaded) */
  source?: ValueSource | null;
}

export function makeEnsemble(meta: EnsembleMeta, data: Float32Array): Ensemble {
  const { M, T, X, Y, Z } = meta;
  const N3 = X * Y * Z;
  if (data.length !== M * T * N3) {
    throw new Error(`data has ${data.length} values, expected ${M * T * N3}`);
  }
  const runNames =
    meta.members && meta.members.length === M
      ? meta.members
      : Array.from({ length: M }, (_, e) => `m${String(e + 1).padStart(2, '0')}`);
  const params =
    meta.member_params && meta.member_params.length === M
      ? meta.member_params
      : Array.from({ length: M }, (_, e) => (M > 1 ? e / (M - 1) : 0));
  return { meta, M, T, X, Y, Z, N3, data, runNames, params };
}

/**
 * The same runs and time steps at only the listed voxels (a copy), as an ensemble of its own: a row of
 * `voxels.length` voxels. What a worker thread gets of the data, and what a back end is checked on.
 */
export function pickVoxels(ens: Ensemble, voxels: ArrayLike<number>): Ensemble {
  const n = voxels.length;
  const data = new Float32Array(ens.M * ens.T * n);
  for (let k = 0, at = 0; k < ens.M * ens.T; k++)
    for (let i = 0; i < n; i++) data[at++] = ens.data[k * ens.N3 + voxels[i]];
  return makeEnsemble(slabMeta(ens, n), data);
}

/** The voxels v0 .. v1 − 1 of every run and time step (a copy), as an ensemble of its own. */
export function sliceVoxels(ens: Ensemble, v0: number, v1: number): Ensemble {
  const n = v1 - v0;
  const data = new Float32Array(ens.M * ens.T * n);
  for (let k = 0; k < ens.M * ens.T; k++)
    data.set(ens.data.subarray(k * ens.N3 + v0, k * ens.N3 + v1), k * n);
  return makeEnsemble(slabMeta(ens, n), data);
}

const slabMeta = (ens: Ensemble, n: number): EnsembleMeta => ({
  M: ens.M,
  T: ens.T,
  X: n,
  Y: 1,
  Z: 1,
  data_min: ens.meta.data_min,
  data_max: ens.meta.data_max,
  member_params: ens.params,
  data_file: '',
});

/** Where volume (run e, time t) starts in `data`. */
export const volumeOffset = (ens: Ensemble, e: number, t: number): number =>
  (e * ens.T + t) * ens.N3;

/** Voxel index inside one volume. */
export const voxelIndex = (ens: Ensemble, x: number, y: number, z: number): number =>
  (z * ens.Y + y) * ens.X + x;

/** The value of run e at time t at voxel v. */
export const valueAt = (ens: Ensemble, e: number, t: number, v: number): number =>
  ens.data[(e * ens.T + t) * ens.N3 + v];
