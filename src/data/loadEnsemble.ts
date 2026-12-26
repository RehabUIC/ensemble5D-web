// loadEnsemble.ts — downloads a dataset (meta.json + gzipped values) and unpacks it in the browser.
// Values are float32, or bytes (meta.dtype "uint8": 0..255 = data_min..data_max), which download 4× smaller.
import { makeEnsemble, type Ensemble, type EnsembleMeta } from './ensemble';

/** Datasets that ship with the site (folders in public/data/). */
export const DATASETS = [
  { id: 'ball_speed', label: 'Ball speed (synthetic)' },
  { id: 'lungs', label: 'Lungs, monthly scans (synthetic CT)' },
  { id: 'chest', label: 'Chest, monthly scans (synthetic CT)' },
  { id: 'lung119', label: 'Lung 119, real 4D CT' },
  { id: 'multibreath_p107', label: 'Multi-breath 4DCT, patient P107 (real)' },
  { id: 'scalarflow', label: 'ScalarFlow smoke plumes (real)' },
];

/** `onProgress` gets 0..1 while the values download. */
export async function loadEnsemble(
  id: string,
  onProgress?: (fraction: number) => void,
): Promise<Ensemble> {
  const base = `${import.meta.env.BASE_URL}data/${id}/`;
  const metaResponse = await fetch(base + 'meta.json');
  if (!metaResponse.ok) throw new Error(`could not load ${base}meta.json (${metaResponse.status})`);
  const meta = (await metaResponse.json()) as EnsembleMeta;

  const bytes = await download(base + meta.data_file, onProgress);
  const buffer = await gunzipIfNeeded(bytes);
  if (meta.dtype === 'uint8') {
    const b = new Uint8Array(buffer);
    const values = new Float32Array(b.length);
    const lo = meta.data_min;
    const k = (meta.data_max - meta.data_min) / 255;
    for (let i = 0; i < b.length; i++) values[i] = lo + b[i] * k;
    const ens = makeEnsemble(meta, values);
    ens.raw8 = b; // kept: the alignment reads the data as loaded
    return ens;
  }
  return makeEnsemble(meta, new Float32Array(buffer));
}

async function download(url: string, onProgress?: (f: number) => void): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`could not load ${url} (${response.status})`);
  const total = Number(response.headers.get('content-length')) || 0;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    if (total > 0) onProgress?.(Math.min(1, received / total));
  }
  onProgress?.(1);
  const all = new Uint8Array(received);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.length;
  }
  return all;
}

// A gzip file starts with the bytes 1f 8b. Some servers unpack it on the way: then it is used as it is.
async function gunzipIfNeeded(bytes: Uint8Array): Promise<ArrayBuffer> {
  if (bytes.length < 2 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  }
  const stream = new Blob([bytes as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

/** The velocity of a data set (meta.velocity): speed bytes for every voxel and the coarse 3D velocity grid. */
export interface Velocity {
  speed8: Uint8Array;
  flow: Int8Array;
}

export async function loadVelocity(
  id: string,
  meta: EnsembleMeta,
  onProgress?: (fraction: number) => void,
): Promise<Velocity> {
  const v = meta.velocity;
  if (!v) throw new Error('this data set has no velocity');
  const base = `${import.meta.env.BASE_URL}data/${id}/`;
  const speed = await gunzipIfNeeded(await download(base + v.file, onProgress));
  const flow = await gunzipIfNeeded(await download(base + v.flow_file));
  return { speed8: new Uint8Array(speed), flow: new Int8Array(flow) };
}
