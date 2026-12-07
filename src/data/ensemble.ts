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

/** Where volume (run e, time t) starts in `data`. */
export const volumeOffset = (ens: Ensemble, e: number, t: number): number =>
  (e * ens.T + t) * ens.N3;

/** Voxel index inside one volume. */
export const voxelIndex = (ens: Ensemble, x: number, y: number, z: number): number =>
  (z * ens.Y + y) * ens.X + x;

/** The value of run e at time t at voxel v. */
export const valueAt = (ens: Ensemble, e: number, t: number, v: number): number =>
  ens.data[(e * ens.T + t) * ens.N3 + v];
