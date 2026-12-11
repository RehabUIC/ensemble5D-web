// tablePainter.ts — paints a core's table onto a canvas, laid out in the table's own 3D space exactly as the Unity
// viewer's (UpdateVoxelPlot / LayoutVoxelPlot / SetPlotLabels). Units are the scene's: W = the volume's width.
//
//          time →                                   over time · max
//   runs  t0 t5 …                                   ┌──┐
//   over runs · mean ▕█████ strip (member first) ███▏│██│ = 0.83
//   ┃┃ m01 ▕ grid: run × time, the picked voxel ▏ δ  ┌──┐
//   ┃┃ m02 ▕ value of each run at each step      ▏    │██│ column (time first)
//   MF TF                                              └──┘
//   Γ +0.57          core 1
//
// The canvas covers the whole table (labels included); EnsembleScene puts it on a plane above the volume.
import { sampleColormap, type ColormapName } from '../render/colormaps';
import type { RunOp, TimeOp } from '../stats/ops';
import { themeFor } from './theme';

export interface TableData {
  M: number;
  T: number;
  runNames: string[];
  /** the volume's width W and the grid's height (scene units) */
  W: number;
  wallH: number;
  /** grid[e][t]: after δ;  raw[e][t]: before δ (the raw table behind) */
  grid: number[][];
  raw: number[][];
  rawShown: boolean;
  runOn: boolean[];
  /** the selected time steps (violet frames) */
  steps: number[];
  timeFirst: boolean;
  rowStrip: number[];
  colStrip: number[];
  /** the final value at this voxel (by the shown order), and both routes */
  final: number;
  mf: number;
  tf: number;
  rho: RunOp;
  sigma: TimeOp;
  deltas: number[];
  /** colour scales: the data's top, the strip's, the final cell's */
  dataMax: number;
  stripMax: number;
  finalMax: number;
  /** the colour map (the same as the volumes') */
  colormap: ColormapName;
  colormapReversed: boolean;
  showValues: boolean;
  newTableTransparency: number;
  colour: string;
  /** the core's number and where its link meets the table (x, scene units), null = none */
  coreNumber: number;
  linkX: number | null;
  /** the run row frames: hover (faint) and selected (bright), −1 = none */
  rowHover: number;
  rowSelected: number;
}

/** The table's extent and its parts, in scene units (y = 0 at the grid's bottom). */
export interface TableLayout {
  W: number;
  WH: number;
  pad: number;
  rowH: number;
  rowGap: number;
  colX0: number;
  colW: number;
  barW: number;
  routeX: [number, number];
  scaleX: number;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

const RUN_NAME: Record<RunOp, string> = {
  none: 'none',
  mean: 'mean',
  max: 'max',
  min: 'min',
  median: 'median',
  std: 'std',
  frac: 'frac > h',
  slope: 'slope over p',
  one: 'one run',
};
const TIME_NAME: Record<TimeOp, string> = {
  none: 'none',
  mean: 'mean',
  max: 'max',
  min: 'min',
  median: 'median',
  std: 'std',
  argmax: 'argmax',
  scrub: 'scrub',
  frac: 'frac > h',
};

// colours (Unity's values; the panel and the text follow the theme: set at the start of each paint)
let PANEL = [9, 10, 15]; // 0.035, 0.04, 0.06
const EMPTY = [56, 69, 94]; // 0.22, 0.27, 0.37
let INK = [235, 237, 245];
let AXIS = 'rgb(235,237,245)';
let DIM = 'rgb(184,194,214)';
function useTheme(name: ColormapName, reversed: boolean): void {
  const t = themeFor(name, reversed);
  PANEL = t.panelRgb;
  INK = t.textRgb;
  AXIS = `rgb(${INK.join(',')})`;
  DIM = `rgb(${t.quietRgb.join(',')})`;
}
const MF_COL = 'rgb(107,194,255)';
const TF_COL = 'rgb(255,158,66)';
const VIOLET = 'rgb(199,133,255)';
const DELTA_HEAD = 'rgb(255,189,71)';
const FONT = "'Segoe UI', system-ui, sans-serif";
/** one UI pixel of Unity's table labels, as a share of W (a label 80 px wide = 0.12 W) */
const UI_PX = 0.0015;
/** canvas pixels per scene unit */
const K = 1150;

export function tableLayout(W: number, WH: number, M: number, T: number): TableLayout {
  const pad = W * 0.012;
  const rowH = WH / Math.max(M, 1);
  const rowGap = rowH * 0.7;
  const colX0 = W / 2 + W * 0.14;
  const colW = Math.max((W / Math.max(T, 1)) * 1.6, W * 0.03);
  const barW = W * 0.032;
  const right = -W / 2 - W * 0.085; // just left of the run names
  const routeX: [number, number] = [right - barW * 0.5 - barW * 1.6, right - barW * 0.5];
  const scaleX = routeX[0] - barW * 1.1;
  return {
    W,
    WH,
    pad,
    rowH,
    rowGap,
    colX0,
    colW,
    barW,
    routeX,
    scaleX,
    xMin: scaleX - W * 0.075,
    xMax: colX0 + colW + W * 0.15,
    yMin: -pad * 4.2,
    yMax: WH + rowGap + rowH + pad * 6.5,
  };
}

// the colour map of the table being painted: the same one as the volumes (set at the start of each paint)
let map: { name: ColormapName; reversed: boolean } = { name: 'viridis', reversed: false };
const plotColour = (n: number): number[] => sampleColormap(map.name, map.reversed, n);
const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};
const mix = (a: number[], b: number[], t: number) => a.map((x, i) => x + (b[i] - x) * t);
const rgba = (c: number[], a: number) =>
  `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a.toFixed(3)})`;

/** A cell's colour and alpha for value x (Unity's PaintGrid / StripCell). */
function cell(
  x: number,
  max: number,
  on: boolean,
  opts: { raw?: boolean; seeThrough?: boolean; tr?: number } = {},
): [number[], number] {
  let c: number[];
  let a: number;
  if (Number.isNaN(x)) {
    c = [15, 15, 18];
    a = 0.9;
  } else {
    const n = Math.min(1, Math.max(0, x / Math.max(max, 1e-9)));
    const sig = smooth(n * 4);
    c = mix(EMPTY, plotColour(0.15 + 0.85 * n), sig);
    a = opts.seeThrough
      ? 0.95 + (0.16 + (0.8 - 0.16) * sig - 0.95) * (opts.tr ?? 0)
      : opts.raw
        ? 1
        : 0.95;
  }
  if (!on) {
    c = mix(c, PANEL, 0.72);
    a = 0.7;
  }
  if (opts.raw) c = mix(c, [77, 82, 97], 0.3);
  return [c, a];
}

export class TablePainter {
  readonly canvas = document.createElement('canvas');
  layout: TableLayout = tableLayout(1, 0.35, 1, 1);
  /** bumps on every paint (the dock windows copy the picture when it changes) */
  version = 0;

  paint(d: TableData): void {
    map = { name: d.colormap, reversed: d.colormapReversed };
    useTheme(d.colormap, d.colormapReversed);
    const L = (this.layout = tableLayout(d.W, d.wallH, d.M, d.T));
    const cw = Math.ceil((L.xMax - L.xMin) * K);
    const chh = Math.ceil((L.yMax - L.yMin) * K);
    if (this.canvas.width !== cw || this.canvas.height !== chh) {
      this.canvas.width = cw;
      this.canvas.height = chh;
    }
    const g = this.canvas.getContext('2d')!;
    g.clearRect(0, 0, cw, chh);
    const X = (x: number) => (x - L.xMin) * K;
    const Y = (y: number) => (L.yMax - y) * K;
    const px = (uiPx: number) => uiPx * UI_PX * d.W * K; // Unity UI pixels → canvas pixels
    const { M, T, W } = d;
    const WH = L.WH;

    const text = (
      s: string,
      x: number,
      y: number,
      col: string,
      size: number,
      align: CanvasTextAlign,
      base: CanvasTextBaseline,
      weight = 700,
    ) => {
      g.font = `${weight} ${px(size)}px ${FONT}`;
      g.fillStyle = col;
      g.textAlign = align;
      g.textBaseline = base;
      const lines = s.split('\n');
      const lh = px(size) * 1.15;
      const y0 = base === 'bottom' ? Y(y) - (lines.length - 1) * lh : Y(y);
      lines.forEach((ln, i) => g.fillText(ln, X(x), y0 + i * lh));
    };
    const frame = (x0: number, y0: number, x1: number, y1: number, col: string, w: number) => {
      g.strokeStyle = col;
      g.lineWidth = w * K;
      g.strokeRect(X(x0), Y(y1), (x1 - x0) * K, (y1 - y0) * K);
    };
    const fmt = (x: number) => (Number.isNaN(x) ? '—' : x.toFixed(2));

    // ---- the grid (texels as Unity's: 36 per cell, gutters of 6, rounded corners)
    const CellW = 36;
    const Gap = 6;
    const CellH = Math.min(144, Math.max(18, Math.round(CellW * (WH / M / (W / T)))));
    const tw = T * CellW + Gap;
    const th = M * CellH + Gap;
    const gx = (texel: number) => X(-W / 2 + (texel / tw) * W);
    const gy = (texel: number) => Y(WH - (texel / th) * WH); // texel 0 = the top row
    const seeThrough = d.rawShown;
    const bgA = seeThrough ? 0.8 + (0.1 - 0.8) * d.newTableTransparency : 0.8;
    g.fillStyle = rgba(PANEL, bgA);
    g.fillRect(X(-W / 2), Y(WH), W * K, WH * K);
    const rounded = (x0: number, y0: number, x1: number, y1: number) => {
      const r = Math.max(Math.min(x1 - x0, y1 - y0) * 0.5 * 0.42, 1);
      g.beginPath();
      g.roundRect(x0, y0, x1 - x0, y1 - y0, r);
      g.fill();
    };
    for (let e = 0; e < M; e++)
      for (let t = 0; t < T; t++) {
        const [c, a] = cell(d.grid[e][t], d.dataMax, d.runOn[e], {
          seeThrough,
          tr: d.newTableTransparency,
        });
        g.fillStyle = rgba(c, a);
        rounded(gx(t * CellW + Gap), gy(e * CellH + Gap), gx((t + 1) * CellW), gy((e + 1) * CellH));
      }
    // the selected time steps: a violet frame in the gutters around each block (not brightness)
    const lit = new Set(d.steps);
    g.fillStyle = VIOLET;
    for (let t = 0; t < T; t++) {
      if (!lit.has(t)) continue;
      const a0 = t;
      while (t + 1 < T && lit.has(t + 1)) t++;
      const xl = gx(a0 * CellW);
      const xr = gx((t + 1) * CellW + Gap);
      const gw = gx(Gap) - gx(0);
      const yt = gy(0);
      const yb = gy(th);
      const gh = gy(Gap) - gy(0);
      g.fillRect(xl, yt, gw, yb - yt);
      g.fillRect(xr - gw, yt, gw, yb - yt);
      g.fillRect(xl, yt, xr - xl, gh);
      g.fillRect(xl, yb - gh, xr - xl, gh);
    }
    // the values over the cells: "0.00" fills ~80 % of a cell, at most ~55 % of a row
    if (d.showValues) {
      const cellPx = (W / T) * K;
      const rowPx = (WH / M) * K;
      g.font = `700 100px ${FONT}`;
      const ref = g.measureText('0.00').width / 100;
      const fs = Math.min((0.8 * cellPx) / ref, 0.55 * rowPx);
      g.font = `700 ${fs}px ${FONT}`;
      g.fillStyle = '#ffffff';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      for (let e = 0; e < M; e++)
        for (let t = 0; t < T; t++) {
          const v = d.grid[e][t];
          g.fillText(
            Number.isNaN(v) ? 'N/A' : v.toFixed(2),
            gx(t * CellW + Gap + (CellW - Gap) / 2),
            gy(e * CellH + Gap + (CellH - Gap) / 2),
          );
        }
    }
    const frameCol = withAlpha(d.colour, 0.75);
    frame(-W / 2, 0, W / 2, WH, frameCol, 0.0025);

    // ---- the result strips: a row above the grid (member first) or a column at its right (time first)
    const ry0 = WH + L.rowGap;
    const ry1 = ry0 + L.rowH;
    const cx0 = L.colX0;
    const cx1 = cx0 + L.colW;
    const stripCell = (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      v: number,
      max: number,
      on = true,
    ) => {
      const [c, a] = cell(v, max, on);
      g.fillStyle = rgba(c, a);
      const gw = (Gap / CellW) * (W / T) * K * 0.5;
      rounded(X(x0) + gw, Y(y1) + gw, X(x1) - gw, Y(y0) - gw);
    };
    if (!d.timeFirst) {
      g.fillStyle = rgba(PANEL, 0.8);
      g.fillRect(X(-W / 2), Y(ry1), W * K, L.rowH * K);
      for (let t = 0; t < T; t++)
        stripCell(
          -W / 2 + (W * t) / T,
          ry0,
          -W / 2 + (W * (t + 1)) / T,
          ry1,
          d.rowStrip[t],
          d.stripMax,
        );
      frame(-W / 2, ry0, W / 2, ry1, frameCol, 0.0025);
    } else {
      g.fillStyle = rgba(PANEL, 0.8);
      g.fillRect(X(cx0), Y(WH), L.colW * K, WH * K);
      for (let e = 0; e < M; e++)
        stripCell(
          cx0,
          WH - ((e + 1) * WH) / M,
          cx1,
          WH - (e * WH) / M,
          d.colStrip[e],
          d.stripMax,
          d.runOn[e],
        );
      frame(cx0, 0, cx1, WH, frameCol, 0.0025);
    }
    // the corner: the strip combined by the second step = the final value here
    g.fillStyle = rgba(PANEL, 0.8);
    g.fillRect(X(cx0), Y(ry1), L.colW * K, L.rowH * K);
    stripCell(cx0, ry0, cx1, ry1, d.final, d.finalMax);
    frame(cx0, ry0, cx1, ry1, d.colour, 0.0035);

    // ---- route bars at the grid's left: a faint track, the value bar on it (0..1), a 0 ½ 1 scale line
    const bar = (k: 0 | 1, v: number, col: string) => {
      const x = L.routeX[k];
      g.fillStyle = 'rgba(82,92,117,0.45)';
      g.fillRect(X(x - L.barW / 2), Y(WH), L.barW * K, WH * K);
      const hgt = Number.isNaN(v) ? 0 : Math.min(1, Math.max(0, v)) * WH;
      if (hgt > WH * 0.004) {
        g.fillStyle = col;
        g.fillRect(X(x - L.barW / 2), Y(hgt), L.barW * K, hgt * K);
      }
    };
    bar(0, d.mf, MF_COL);
    bar(1, d.tf, TF_COL);
    g.strokeStyle = rgba(INK, 0.95);
    g.lineWidth = 0.0025 * K;
    g.beginPath();
    g.moveTo(X(L.scaleX), Y(0));
    g.lineTo(X(L.scaleX), Y(WH));
    const tk = L.barW * 0.45;
    for (let k = 0; k <= 4; k++) {
      const yk = (WH * k) / 4;
      g.moveTo(X(L.scaleX), Y(yk));
      g.lineTo(X(L.scaleX - (k % 2 === 0 ? tk : tk * 0.55)), Y(yk));
    }
    g.stroke();

    // ---- the labels
    const pad = L.pad;
    const step = Math.max(1, Math.round((T - 1) / 5));
    for (let e = 0; e < M; e++)
      text(
        d.runNames[e],
        -W / 2 - pad,
        WH * (1 - (e + 0.5) / M),
        d.runOn[e] ? AXIS : rgba(INK, 0.4),
        13,
        'right',
        'middle',
      );
    // each run's δ, in its own column right of the grid: warm = later, cool = earlier, grey = none
    const dx = W / 2 + pad * 3.5;
    for (let e = 0; e < M; e++) {
      const dv = d.deltas[e];
      const col = dv > 0.005 ? [255, 148, 64] : dv < -0.005 ? [107, 184, 255] : [184, 189, 199];
      text(
        Math.abs(dv) < 0.005 ? '0' : (dv > 0 ? '+' : '−') + Math.abs(dv).toFixed(2),
        dx,
        WH * (1 - (e + 0.5) / M),
        rgba(col, d.runOn[e] ? 1 : 0.4),
        13,
        'left',
        'middle',
      );
    }
    text('δ', dx, WH + pad * 0.5, DELTA_HEAD, 14, 'left', 'bottom', 800);
    const hdr = WH + (d.timeFirst ? 0 : L.rowGap + L.rowH);
    if (!d.timeFirst)
      text(
        `over runs · ${RUN_NAME[d.rho]}`,
        -W / 2 - pad,
        ry0 + L.rowH * 0.5,
        d.colour,
        13,
        'right',
        'middle',
      );
    else
      text(
        `over time\n${TIME_NAME[d.sigma]}`,
        cx0 + L.colW / 2,
        -pad * 0.5,
        d.colour,
        13,
        'center',
        'top',
      );
    const second = d.timeFirst
      ? `over runs · ${RUN_NAME[d.rho]}`
      : `over time · ${TIME_NAME[d.sigma]}`;
    text(second, cx0 + L.colW / 2, ry1 + pad * 0.5, d.colour, 13, 'center', 'bottom');
    text(`= ${fmt(d.final)}`, cx1 + pad, ry0 + L.rowH * 0.5, d.colour, 15, 'left', 'middle');
    text('runs', -W / 2 - pad, hdr + pad * 0.5, AXIS, 14, 'right', 'bottom');
    for (let t = 0; t < T; t += step) {
      if (t > 0 && T - 1 - t < step / 2) continue;
      text(`t${t}`, -W / 2 + (W * (t + 0.5)) / T, hdr + pad * 0.5, DIM, 14, 'center', 'bottom');
    }
    text(`t${T - 1}`, -W / 2 + (W * (T - 0.5)) / T, hdr + pad * 0.5, DIM, 14, 'center', 'bottom');
    text('time →', 0, hdr + pad * 3.2, AXIS, 14, 'center', 'bottom');
    if (d.rawShown)
      text(
        'behind: raw,\nbefore the δ slide',
        W / 2 + pad * 3.5,
        -pad * 1.2,
        DIM,
        12,
        'left',
        'top',
      );
    // route bars: scale ticks, the values above the bars, MF / TF under them, and the gap
    const xs = L.scaleX - L.barW * 0.6;
    for (const k of [0, 0.5, 1])
      text(k === 0.5 ? '.5' : String(k), xs, WH * k, AXIS, 13, 'right', 'middle');
    ([0, 1] as const).forEach((k) => {
      const v = k === 0 ? d.mf : d.tf;
      const col = k === 0 ? MF_COL : TF_COL;
      const top = Number.isNaN(v) ? 0 : Math.min(1, Math.max(0, v)) * WH;
      text(fmt(v), L.routeX[k], top + pad * 0.4, col, 13, 'center', 'bottom', 800);
      text(k === 0 ? 'MF' : 'TF', L.routeX[k], -pad * 0.5, col, 13, 'center', 'top', 800);
    });
    const gap = d.tf - d.mf;
    text(
      `Γ ${Number.isNaN(gap) ? '—' : Math.abs(gap) < 0.005 ? '0' : (gap > 0 ? '+' : '−') + Math.abs(gap).toFixed(2)}`,
      (L.routeX[0] + L.routeX[1]) / 2,
      -pad * 2.6,
      AXIS,
      13,
      'center',
      'top',
    );
    // where the link from the picked voxel meets the table
    if (d.linkX !== null)
      text(`core ${d.coreNumber}`, d.linkX, -pad * 0.6, d.colour, 14, 'center', 'top', 800);

    // ---- a run's row: hover = faint frame, selected = bright frame
    const rowFrame = (e: number, col: string, w: number) => {
      if (e < 0 || e >= M) return;
      const rh = WH / M;
      const yt = WH - e * rh;
      const p2 = W * 0.006;
      frame(-W / 2 - p2, yt - rh, W / 2 + p2, yt, col, w);
    };
    if (d.rowHover !== d.rowSelected) rowFrame(d.rowHover, rgba(INK, 0.6), 0.0022);
    rowFrame(d.rowSelected, AXIS, 0.0045);
    this.version++;
  }

  /** The raw table (values before the δ slide): the grid alone, a little muted, opaque. */
  paintRaw(d: TableData, out: HTMLCanvasElement): void {
    map = { name: d.colormap, reversed: d.colormapReversed };
    useTheme(d.colormap, d.colormapReversed);
    const W = d.W;
    const WH = d.wallH;
    const { M, T } = d;
    const CellW = 36;
    const Gap = 6;
    const CellH = Math.min(144, Math.max(18, Math.round(CellW * (WH / M / (W / T)))));
    const tw = T * CellW + Gap;
    const th = M * CellH + Gap;
    const sx = (W * K) / tw;
    const sy = (WH * K) / th;
    out.width = Math.ceil(W * K);
    out.height = Math.ceil(WH * K);
    const g = out.getContext('2d')!;
    g.fillStyle = rgba(PANEL, 1);
    g.fillRect(0, 0, out.width, out.height);
    for (let e = 0; e < M; e++)
      for (let t = 0; t < T; t++) {
        const [c, a] = cell(d.raw[e][t], d.dataMax, d.runOn[e], { raw: true });
        g.fillStyle = rgba(c, a);
        const x0 = (t * CellW + Gap) * sx;
        const y0 = (e * CellH + Gap) * sy;
        const w = (CellW - Gap) * sx;
        const h = (CellH - Gap) * sy;
        g.beginPath();
        g.roundRect(x0, y0, w, h, Math.max(Math.min(w, h) * 0.21, 1));
        g.fill();
      }
    g.strokeStyle = 'rgba(158,173,204,0.55)';
    g.lineWidth = 0.002 * K;
    g.strokeRect(0, 0, out.width, out.height);
  }
}

function withAlpha(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
