// transfer.ts — the opacity transfer function: how see-through a value is. The same formula as the shader's
// (volumeShader.ts, tfShape), here for the preview in the settings panel and for the tests.
//
// n is the value on the colour range (0 = the range's bottom, 1 = its top).

export interface OpacityCurve {
  /** below `from` a value is invisible; at `to` and above it has the full opacity (both 0..1) */
  from: number;
  to: number;
  /** the curve between them: 1 = a straight ramp, above 1 keeps low values fainter, below 1 lifts them */
  gamma: number;
  /** false: every value above `from` has the same opacity */
  followValue: boolean;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Opacity 0..1 of value n, before the density (the overall strength) is applied. */
export function opacityShape(n: number, c: OpacityCurve): number {
  if (!c.followValue) return 0.5 * smoothstep(c.from + 0.005, c.from + 0.03, n);
  const t = clamp01((n - c.from) / Math.max(c.to - c.from, 1e-4));
  return Math.pow(t, c.gamma);
}

/** The light's direction (towards the light) from its angles: 0°, 0° = a headlight at the viewer. */
export function lightDirection(azimuthDeg: number, elevationDeg: number): [number, number, number] {
  const az = (azimuthDeg * Math.PI) / 180;
  const el = (elevationDeg * Math.PI) / 180;
  return [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)];
}
