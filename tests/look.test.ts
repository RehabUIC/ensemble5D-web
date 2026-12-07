import { describe, expect, it } from 'vitest';
import { LOOK_PRESETS, initialState } from '../src/app/state';
import { makeEnsemble } from '../src/data/ensemble';
import { COLORMAPS, colormapBytes, sampleColormap } from '../src/render/colormaps';
import { lightDirection, opacityShape } from '../src/render/transfer';
import { histogram } from '../src/ui/transferPreview';

describe('colour maps', () => {
  it('every map has 256 opaque colours', () => {
    for (const m of COLORMAPS) {
      const lut = colormapBytes(m.id);
      expect(lut.length).toBe(256 * 4);
      expect(lut[3]).toBe(255);
      expect(lut[255 * 4 + 3]).toBe(255);
    }
  });
  it('viridis runs from dark purple to yellow', () => {
    expect(sampleColormap('viridis', false, 0)).toEqual([0x44, 0x01, 0x54]);
    expect(sampleColormap('viridis', false, 1)).toEqual([0xfd, 0xe7, 0x25]);
  });
  it('reversed is the same map backwards', () => {
    expect(sampleColormap('magma', true, 0)).toEqual(sampleColormap('magma', false, 1));
    expect(sampleColormap('magma', true, 1)).toEqual(sampleColormap('magma', false, 0));
  });
  it('classic is the Unity map: blue, teal, yellow', () => {
    expect(sampleColormap('classic', false, 0)).toEqual([26, 31, 115]);
    expect(sampleColormap('classic', false, 1)).toEqual([255, 230, 64]);
    const mid = sampleColormap('classic', false, 0.5);
    expect(Math.abs(mid[0] - 26)).toBeLessThanOrEqual(2);
    expect(Math.abs(mid[1] - 166)).toBeLessThanOrEqual(2);
  });
  it('perceptual maps get lighter all the way up', () => {
    const light = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    for (const name of ['viridis', 'magma', 'inferno', 'cividis', 'grays'] as const)
      for (let i = 1; i <= 20; i++)
        expect(light(sampleColormap(name, false, i / 20)), `${name} at ${i}/20`).toBeGreaterThan(
          light(sampleColormap(name, false, (i - 1) / 20)),
        );
  });
  it('turbo is green in the middle', () => {
    const [r, g, b] = sampleColormap('turbo', false, 0.5);
    expect(g).toBeGreaterThan(230);
    expect(g).toBeGreaterThan(r);
    expect(r).toBeGreaterThan(b);
  });
});

describe('opacity transfer function', () => {
  const curve = { from: 0.2, to: 0.8, gamma: 1, followValue: true };
  it('is 0 up to From, 1 from To, a straight ramp between (γ = 1)', () => {
    expect(opacityShape(0.1, curve)).toBe(0);
    expect(opacityShape(0.2, curve)).toBe(0);
    expect(opacityShape(0.5, curve)).toBeCloseTo(0.5, 10);
    expect(opacityShape(0.8, curve)).toBe(1);
    expect(opacityShape(1, curve)).toBe(1);
  });
  it('γ above 1 keeps low values fainter, below 1 lifts them', () => {
    expect(opacityShape(0.5, { ...curve, gamma: 2 })).toBeCloseTo(0.25, 10);
    expect(opacityShape(0.5, { ...curve, gamma: 0.5 })).toBeCloseTo(Math.sqrt(0.5), 10);
  });
  it('not following the value: one opacity for everything above From', () => {
    const even = { ...curve, followValue: false };
    expect(opacityShape(0.2, even)).toBe(0);
    expect(opacityShape(0.4, even)).toBe(0.5);
    expect(opacityShape(1, even)).toBe(0.5);
  });
});

describe('light direction', () => {
  it('0°, 0° is a headlight (towards the viewer)', () => {
    const d = lightDirection(0, 0);
    expect(d[0]).toBeCloseTo(0, 10);
    expect(d[1]).toBeCloseTo(0, 10);
    expect(d[2]).toBeCloseTo(1, 10);
  });
  it('the key light is up, left, in front, and has length 1', () => {
    const [x, y, z] = lightDirection(-42, 48);
    expect(x).toBeLessThan(0);
    expect(y).toBeGreaterThan(0);
    expect(z).toBeGreaterThan(0);
    expect(Math.hypot(x, y, z)).toBeCloseTo(1, 10);
  });
});

describe('the transfer function preview', () => {
  it('counts every shown value once: not empty space, not values outside the window', () => {
    const values = Float32Array.from([0, 0, 0.1, 0.25, 0.5, 0.75, 2, 0.9]);
    const all = histogram({ values, vMin: 0, vMax: 1, winLo: -1e9, winHi: 1e9, level: 0.5 });
    expect(all.reduce((a, b) => a + b, 0)).toBeCloseTo(6, 6); // the two zeros are empty space
    expect(all[63]).toBeGreaterThanOrEqual(1); // 2 is above the range: counted at its top
    const win = histogram({ values, vMin: 0, vMax: 1, winLo: 0.2, winHi: 0.8, level: 0.5 });
    expect(win.reduce((a, b) => a + b, 0)).toBeCloseTo(3, 6);
  });
});

describe('look presets', () => {
  it('the viewer starts on the Balanced preset', () => {
    const ens = makeEnsemble(
      { M: 1, T: 1, X: 1, Y: 1, Z: 1, data_min: 0, data_max: 1, data_file: '' },
      new Float32Array(1),
    );
    const s = initialState(ens, 'test');
    for (const [k, v] of Object.entries(LOOK_PRESETS.balanced))
      expect(s[k as keyof typeof s], k).toBe(v);
  });
  it('every preset sets the same settings', () => {
    const keys = (p: object) => Object.keys(p).sort();
    expect(keys(LOOK_PRESETS.density)).toEqual(keys(LOOK_PRESETS.balanced));
    expect(keys(LOOK_PRESETS.boundaries)).toEqual(keys(LOOK_PRESETS.balanced));
  });
});
