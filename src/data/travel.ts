// travel.ts — "Value means: Travel": how far the tissue at each voxel is from where it was at the first time step.
// It goes up while the tissue moves away and back down as it returns (a breath: out, then back).
//
// The tissue is followed with the 3D velocity (velocity.flow, a coarse grid, voxels per step). For every run an
// "origin map" O_t(p) holds where the tissue now at voxel p was at t0. It starts as O_0(p) = p and is carried
// along step by step (semi-Lagrangian): the tissue at p at step t came from q = p − d(p), d the displacement over
// the step (the mean of the velocity at t − 1 and t), so O_t(p) = O_{t−1}(q) (trilinear). The travel is
// |p − O_t(p)|, 0 where there is no tissue. Stored as bytes, 255 = the largest travel of the whole ensemble.
import type { VelocityMeta } from './ensemble';

export interface Travel {
  /** travel of every voxel, same layout as the data: byte / 255 * maxVoxels */
  bytes: Uint8Array;
  /** the largest travel anywhere, in voxels */
  maxVoxels: number;
}

export interface TravelInput {
  M: number;
  T: number;
  X: number;
  Y: number;
  Z: number;
  /** the coarse velocity grid: 3 signed bytes (x, y, z) per point, byte / 127 * speed_max voxels per step */
  flow: Int8Array;
  meta: Pick<VelocityMeta, 'speed_max' | 'stride' | 'first' | 'grid'>;
  /** tissue there (run e, step t, voxel v)? Where not, the travel is 0. */
  tissue: (e: number, t: number, v: number) => boolean;
}

export function travelFromFlow(inp: TravelInput): Travel {
  const { M, T, X, Y, Z, flow, meta, tissue } = inp;
  const N3 = X * Y * Z;
  const [gx, gy, gz] = meta.grid;
  const per = gx * gy * gz;
  const kf = meta.speed_max / 127;
  // the travel while computing, as 16-bit fractions of the farthest it could be (|velocity| ≤ √3 speed_max per step)
  const bound = Math.sqrt(3) * meta.speed_max * Math.max(T - 1, 1);
  const disp = new Uint16Array(M * T * N3);
  const to16 = 65535 / bound;

  // the coarse grid's two neighbours and weight along each axis, for every voxel coordinate
  const axis = (n: number, g: number) => {
    const i0 = new Int32Array(n);
    const i1 = new Int32Array(n);
    const w = new Float32Array(n);
    for (let c = 0; c < n; c++) {
      const f = Math.min(g - 1, Math.max(0, (c - meta.first) / meta.stride));
      i0[c] = Math.floor(f);
      i1[c] = Math.min(i0[c] + 1, g - 1);
      w[c] = f - i0[c];
    }
    return { i0, i1, w };
  };
  const AX = axis(X, gx);
  const AY = axis(Y, gy);
  const AZ = axis(Z, gz);

  // the velocity at every voxel at step t (trilinear on the coarse grid), voxels per step
  const field = (e: number, t: number, fx: Float32Array, fy: Float32Array, fz: Float32Array) => {
    const base = (e * T + t) * per;
    for (let z = 0, v = 0; z < Z; z++) {
      const k0 = AZ.i0[z] * gy;
      const k1 = AZ.i1[z] * gy;
      const wz = AZ.w[z];
      for (let y = 0; y < Y; y++) {
        const j0 = AY.i0[y];
        const j1 = AY.i1[y];
        const wy = AY.w[y];
        const r00 = (k0 + j0) * gx;
        const r01 = (k0 + j1) * gx;
        const r10 = (k1 + j0) * gx;
        const r11 = (k1 + j1) * gx;
        const w00 = (1 - wz) * (1 - wy);
        const w01 = (1 - wz) * wy;
        const w10 = wz * (1 - wy);
        const w11 = wz * wy;
        for (let x = 0; x < X; x++, v++) {
          const i0 = AX.i0[x];
          const i1 = AX.i1[x];
          const wx = AX.w[x];
          const ux = 1 - wx;
          const a0 = (base + r00 + i0) * 3;
          const b0 = (base + r00 + i1) * 3;
          const a1 = (base + r01 + i0) * 3;
          const b1 = (base + r01 + i1) * 3;
          const a2 = (base + r10 + i0) * 3;
          const b2 = (base + r10 + i1) * 3;
          const a3 = (base + r11 + i0) * 3;
          const b3 = (base + r11 + i1) * 3;
          for (let c = 0; c < 3; c++) {
            const val =
              w00 * (ux * flow[a0 + c] + wx * flow[b0 + c]) +
              w01 * (ux * flow[a1 + c] + wx * flow[b1 + c]) +
              w10 * (ux * flow[a2 + c] + wx * flow[b2 + c]) +
              w11 * (ux * flow[a3 + c] + wx * flow[b3 + c]);
            (c === 0 ? fx : c === 1 ? fy : fz)[v] = val * kf;
          }
        }
      }
    }
  };

  // the origin map (x, y, z of where the tissue was at t0), now (o…) and at the step before (p…)
  let ox = new Float32Array(N3);
  let oy = new Float32Array(N3);
  let oz = new Float32Array(N3);
  let px = new Float32Array(N3);
  let py = new Float32Array(N3);
  let pz = new Float32Array(N3);
  // the velocity at every voxel, at the step before (va…) and now (vb…): each step's field is made once
  let vax = new Float32Array(N3);
  let vay = new Float32Array(N3);
  let vaz = new Float32Array(N3);
  let vbx = new Float32Array(N3);
  let vby = new Float32Array(N3);
  let vbz = new Float32Array(N3);
  const XY = X * Y;

  let max = 0;
  for (let e = 0; e < M; e++) {
    for (let z = 0, v = 0; z < Z; z++)
      for (let y = 0; y < Y; y++)
        for (let x = 0; x < X; x++, v++) {
          ox[v] = x;
          oy[v] = y;
          oz[v] = z;
        }
    field(e, 0, vbx, vby, vbz);
    for (let t = 1; t < T; t++) {
      [vax, vbx] = [vbx, vax];
      [vay, vby] = [vby, vay];
      [vaz, vbz] = [vbz, vaz];
      field(e, t, vbx, vby, vbz);
      [px, ox] = [ox, px];
      [py, oy] = [oy, py];
      [pz, oz] = [oz, pz];
      const out = (e * T + t) * N3;
      for (let z = 0, v = 0; z < Z; z++)
        for (let y = 0; y < Y; y++)
          for (let x = 0; x < X; x++, v++) {
            // where the tissue now here was one step ago
            const qx = x - 0.5 * (vax[v] + vbx[v]);
            const qy = y - 0.5 * (vay[v] + vby[v]);
            const qz = z - 0.5 * (vaz[v] + vbz[v]);
            // trilinear sample of the origin map one step ago at q (clamped to the volume)
            const cx = qx < 0 ? 0 : qx > X - 1 ? X - 1 : qx;
            const cy = qy < 0 ? 0 : qy > Y - 1 ? Y - 1 : qy;
            const cz = qz < 0 ? 0 : qz > Z - 1 ? Z - 1 : qz;
            const x0 = cx | 0;
            const y0 = cy | 0;
            const z0 = cz | 0;
            const dx = x0 < X - 1 ? 1 : 0;
            const dy = y0 < Y - 1 ? X : 0;
            const dz = z0 < Z - 1 ? XY : 0;
            const fx = cx - x0;
            const fy = cy - y0;
            const fz = cz - z0;
            const i000 = z0 * XY + y0 * X + x0;
            const w000 = (1 - fx) * (1 - fy) * (1 - fz);
            const w100 = fx * (1 - fy) * (1 - fz);
            const w010 = (1 - fx) * fy * (1 - fz);
            const w110 = fx * fy * (1 - fz);
            const w001 = (1 - fx) * (1 - fy) * fz;
            const w101 = fx * (1 - fy) * fz;
            const w011 = (1 - fx) * fy * fz;
            const w111 = fx * fy * fz;
            const i100 = i000 + dx;
            const i010 = i000 + dy;
            const i110 = i010 + dx;
            const i001 = i000 + dz;
            const i101 = i001 + dx;
            const i011 = i001 + dy;
            const i111 = i011 + dx;
            const sx =
              w000 * px[i000] +
              w100 * px[i100] +
              w010 * px[i010] +
              w110 * px[i110] +
              w001 * px[i001] +
              w101 * px[i101] +
              w011 * px[i011] +
              w111 * px[i111];
            const sy =
              w000 * py[i000] +
              w100 * py[i100] +
              w010 * py[i010] +
              w110 * py[i110] +
              w001 * py[i001] +
              w101 * py[i101] +
              w011 * py[i011] +
              w111 * py[i111];
            const sz =
              w000 * pz[i000] +
              w100 * pz[i100] +
              w010 * pz[i010] +
              w110 * pz[i110] +
              w001 * pz[i001] +
              w101 * pz[i101] +
              w011 * pz[i011] +
              w111 * pz[i111];
            ox[v] = sx;
            oy[v] = sy;
            oz[v] = sz;
            if (!tissue(e, t, v)) continue;
            const d = Math.hypot(x - sx, y - sy, z - sz);
            disp[out + v] = Math.min(65535, Math.round(d * to16));
            if (d > max) max = d;
          }
    }
  }
  const bytes = new Uint8Array(M * T * N3);
  const k = max > 0 ? 255 / (max * to16) : 0;
  for (let i = 0; i < bytes.length; i++) bytes[i] = Math.min(255, Math.round(disp[i] * k));
  return { bytes, maxVoxels: max };
}
