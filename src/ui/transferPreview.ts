// transferPreview.ts — the picture of the transfer function in the settings panel: which values the big volume
// holds (the bars, on a logarithmic scale), how opaque each value is drawn (the line), and its colour (the bar
// below, with the values at its two ends). In the isosurface modes the line marks the iso level instead.
import type { ViewState } from '../app/state';
import { LUT_SIZE, colormapBytes } from '../render/colormaps';
import { opacityShape } from '../render/transfer';
import type { Control } from './controls';
import { h } from './dom';
import { themeFor } from './theme';

/** What the big volume shows, and the scale it is drawn on. */
export interface ScaleData {
  values: Float32Array;
  /** the colour range */
  vMin: number;
  vMax: number;
  /** the value window (±1e9 = off): values outside it are drawn as 0 */
  winLo: number;
  winHi: number;
  /** the iso level, in the data's units */
  level: number;
}

const BINS = 64;
const W = 592; // canvas pixels (drawn at half that size: sharp on a dense screen)
const H = 150;
const BAR = 22; // height of the colour bar

/**
 * How many voxels fall in each of 64 equal parts of the colour range (empty space, 0, is left out; values above
 * the range count in the last part). Each value is shared between the two nearest parts, so data stored in coarse
 * steps (bytes) gives an even picture, not a comb.
 */
export function histogram(d: ScaleData): Float64Array {
  const bins = new Float64Array(BINS);
  const span = Math.max(d.vMax - d.vMin, 1e-9);
  for (let i = 0; i < d.values.length; i++) {
    const v = d.values[i];
    if (!(v > 0) || v < d.winLo || v > d.winHi) continue;
    const x = ((v - d.vMin) / span) * BINS - 0.5;
    if (x <= -0.5) continue;
    const b = Math.min(BINS - 1, Math.max(0, Math.floor(x)));
    const w = Math.min(1, Math.max(0, x - b));
    bins[b] += b === BINS - 1 ? 1 : 1 - w;
    if (b < BINS - 1) bins[b + 1] += w;
  }
  return bins;
}

/** A value in few digits (the ends of a colour scale). */
export const short = (x: number): string => {
  const a = Math.abs(x);
  if (a === 0) return '0';
  return a >= 100
    ? x.toFixed(0)
    : a >= 10
      ? x.toFixed(1)
      : a >= 1
        ? x.toFixed(2)
        : x.toPrecision(2);
};

export function transferPreview(): Control & { setData: (d: ScaleData) => void } {
  const canvas = h('canvas', { class: 'tf-canvas', width: W, height: H });
  const lo = h('span', {});
  const mid = h('span', { class: 'tf-mid' });
  const hi = h('span', {});
  const el = h('div', { class: 'opt tf' }, canvas, h('div', { class: 'tf-ends' }, lo, mid, hi));
  let data: ScaleData | null = null;
  let bins: Float64Array | null = null;
  let binsOf = ''; // what `bins` was counted from
  let version = 0; // +1 for every new array of values
  let drawn = '';

  function draw(s: ViewState): void {
    if (!data) return;
    const range = [data.vMin, data.vMax, data.winLo, data.winHi];
    const key = JSON.stringify([
      version,
      range,
      data.level,
      s.style,
      s.colormap,
      s.colormapReversed,
      s.opacityFrom,
      s.opacityTo,
      s.opacityGamma,
      s.transparencyByValue,
    ]);
    if (key === drawn) return;
    drawn = key;
    const countKey = JSON.stringify([version, range]);
    if (!bins || binsOf !== countKey) {
      bins = histogram(data);
      binsOf = countKey;
    }
    const g = canvas.getContext('2d')!;
    const plotH = H - BAR - 6;
    g.clearRect(0, 0, W, H);
    const theme = themeFor(s.colormap, s.colormapReversed);
    g.fillStyle = theme.field;
    g.fillRect(0, 0, W, plotH);

    // the values: bars on a logarithmic scale, each in its own colour
    const lut = colormapBytes(s.colormap, s.colormapReversed);
    const top = Math.log1p(Math.max(...bins, 1));
    const bw = W / BINS;
    for (let b = 0; b < BINS; b++) {
      const i = Math.round(((b + 0.5) / BINS) * (LUT_SIZE - 1)) * 4;
      const bh = (Math.log1p(bins[b]) / top) * (plotH - 6);
      g.fillStyle = `rgba(${lut[i]},${lut[i + 1]},${lut[i + 2]},0.55)`;
      g.fillRect(b * bw + 1, plotH - bh, bw - 2, bh);
    }

    g.lineWidth = 3;
    g.strokeStyle = theme.text;
    g.beginPath();
    if (s.style === 'iso' || s.style === 'shells') {
      // the iso level
      const x = ((data.level - data.vMin) / Math.max(data.vMax - data.vMin, 1e-9)) * W;
      const xc = Math.min(W - 2, Math.max(2, x));
      g.moveTo(xc, 0);
      g.lineTo(xc, plotH);
    } else {
      // the opacity of every value
      const curve = {
        from: s.opacityFrom,
        to: s.opacityTo,
        gamma: s.opacityGamma,
        followValue: s.transparencyByValue,
      };
      for (let x = 0; x <= W; x += 2) {
        const y = plotH - 2 - opacityShape(x / W, curve) * (plotH - 6);
        if (x === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
    }
    g.stroke();

    // the colour bar
    for (let x = 0; x < W; x++) {
      const i = Math.round((x / (W - 1)) * (LUT_SIZE - 1)) * 4;
      g.fillStyle = `rgb(${lut[i]},${lut[i + 1]},${lut[i + 2]})`;
      g.fillRect(x, H - BAR, 1, BAR);
    }
    lo.textContent = short(data.vMin);
    mid.textContent =
      s.style === 'iso' || s.style === 'shells'
        ? `iso level ${short(data.level)}`
        : 'bars: values · line: opacity';
    hi.textContent = `${short(data.vMax)} +`;
  }

  return {
    el,
    sync: draw,
    setData(d) {
      if (!data || d.values !== data.values) version++;
      data = d;
    },
  };
}
