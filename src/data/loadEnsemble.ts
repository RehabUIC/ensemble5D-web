// loadEnsemble.ts — downloads a dataset (meta.json + gzipped values) and unpacks it in the browser.
// Values are float32, or bytes (meta.dtype "uint8": 0..255 = data_min..data_max), which download 4× smaller.
import { makeEnsemble, type Ensemble, type EnsembleMeta } from './ensemble';

/** Datasets that ship with the site (folders in public/data/). */
export const DATASETS = [
  { id: 'ball_speed', label: 'Ball speed (synthetic)' },
  { id: 'lungs', label: 'Lungs, monthly scans (synthetic CT)' },
  { id: 'chest', label: 'Chest, monthly scans (synthetic CT)' },
  { id: 'lung119', label: 'Lung 119, real 4D CT' },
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
    return makeEnsemble(meta, zForward(meta, values));
  }
  return makeEnsemble(meta, zForward(meta, new Float32Array(buffer)));
}

/**
 * The data's z axis points forward, away from the viewer, as in Unity (whose camera looks along +z): three.js's
 * camera looks along −z, so each volume's z slices are put in reverse order.
 */
function zForward(meta: EnsembleMeta, data: Float32Array): Float32Array {
  const slab = meta.X * meta.Y;
  const n3 = slab * meta.Z;
  const tmp = new Float32Array(slab);
  for (let v = 0; v + n3 <= data.length; v += n3) {
    for (let z = 0; z < meta.Z >> 1; z++) {
      const a = v + z * slab;
      const b = v + (meta.Z - 1 - z) * slab;
      tmp.set(data.subarray(a, a + slab));
      data.copyWithin(a, b, b + slab);
      data.set(tmp, b);
    }
  }
  return data;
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
