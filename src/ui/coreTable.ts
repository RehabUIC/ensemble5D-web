// coreTable.ts — a core's table: the picked voxel's value for every run (rows) and time step (columns),
// with the statistics around it, as in the Unity viewer:
//   member first → the strip over the table: ρ across the runs at each step, then "= σ" at its end
//   time first   → the column beside it: σ over time on each run, then "= ρ" at its foot
//   MF / TF bars on the left: both routes at this voxel, and their gap Γ = TF − MF
// Drawn on a canvas at the screen's pixel density, so the text stays crisp.
import type { Ensemble } from '../data/ensemble';
import type { VoxelTable } from '../stats/chain';
import { runLabel, timeLabel, type RunOp, type TimeOp } from '../stats/ops';

export interface TableInput {
  ens: Ensemble;
  table: VoxelTable;
  runSelected: boolean[];
  steps: number[];
  time: number;
  timeFirst: boolean;
  rho: RunOp;
  sigma: TimeOp;
  /** colour scale tops: the data, the first step's strip, the final result */
  dataMax: number;
  stripMax: number;
  finalMax: number;
  finalIsTime: boolean;
  deltas: number[];
  showValues: boolean;
  colour: string;
}

const PALETTE = { a: [26, 31, 115], b: [26, 166, 166], c: [255, 230, 64] };
const EMPTY = 'rgb(56, 69, 94)';
const PANEL = '#121317';
const TEXT = '#f6f7fb';
const QUIET = '#b9bfcc';
const MF = '#4fb3ff';
const TF = '#ff9f43';
const FONT = "'Segoe UI', system-ui, sans-serif";

export function plotColour(n: number): string {
  n = Math.min(1, Math.max(0, n));
  const { a, b, c } = PALETTE;
  const m =
    n < 0.5
      ? a.map((x, i) => x + (b[i] - x) * n * 2)
      : b.map((x, i) => x + (c[i] - x) * (n * 2 - 1));
  return `rgb(${m.map(Math.round).join(',')})`;
}

/** The cell colour for value x on a scale topped at max: 0 = calm slate, signal = the volume's colours. */
function cellColour(x: number, max: number): string {
  if (Number.isNaN(x)) return 'rgb(15,15,18)';
  const n = Math.min(1, Math.max(0, x / Math.max(max, 1e-9)));
  if (n < 0.004) return EMPTY;
  const sig = Math.min(1, n * 4);
  const s = sig * sig * (3 - 2 * sig);
  const col = plotColour(0.15 + 0.85 * n)
    .match(/\d+/g)!
    .map(Number);
  const e = [56, 69, 94];
  return `rgb(${e.map((v, i) => Math.round(v + (col[i] - v) * s)).join(',')})`;
}

export interface TableHit {
  run: number;
  time: number;
}

export class CoreTable {
  readonly canvas = document.createElement('canvas');
  private input: TableInput | null = null;
  private geo = { x0: 0, y0: 0, cw: 12, ch: 20, M: 0, T: 0 };

  /** where (run, time) is under the mouse, or null */
  hitTest(clientX: number, clientY: number): TableHit | null {
    const r = this.canvas.getBoundingClientRect();
    const x = clientX - r.left - this.geo.x0;
    const y = clientY - r.top - this.geo.y0;
    if (x < 0 || y < 0) return null;
    const t = Math.floor(x / this.geo.cw);
    const e = Math.floor(y / this.geo.ch);
    if (t >= this.geo.T || e >= this.geo.M) return null;
    return { run: e, time: t };
  }

  valueAt(hit: TableHit): number {
    return this.input ? this.input.table.grid[hit.run][hit.time] : NaN;
  }

  draw(inp: TableInput): void {
    this.input = inp;
    const { ens, table } = inp;
    const { M, T } = ens;
    const cw = Math.max(8, Math.min(34, Math.floor(560 / T)));
    const ch = M > 16 ? 13 : 16;
    const barsW = 64;
    const namesW = 56;
    const x0 = barsW + namesW;
    const stripH = 22;
    const sy = 26; // the member-first strip
    const labelsY = inp.timeFirst ? 34 : sy + stripH + 10; // the row of time labels
    const y0 = labelsY + 10;
    const colW = inp.timeFirst ? 70 : 0;
    const finalW = 86;
    const W = x0 + T * cw + 10 + colW + finalW + 34;
    const H = y0 + M * ch + 48;
    this.geo = { x0, y0, cw, ch, M, T };

    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(W * dpr);
    this.canvas.height = Math.round(H * dpr);
    this.canvas.style.width = `${W}px`;
    this.canvas.style.height = `${H}px`;
    const g = this.canvas.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = PANEL;
    g.fillRect(0, 0, W, H);
    g.textBaseline = 'middle';

    const text = (
      s: string,
      x: number,
      y: number,
      col = TEXT,
      size = 12,
      align: CanvasTextAlign = 'left',
      weight = 700,
    ) => {
      g.font = `${weight} ${size}px ${FONT}`;
      g.fillStyle = col;
      g.textAlign = align;
      g.fillText(s, x, y);
    };
    const fmt = (x: number, time = false) =>
      Number.isNaN(x) ? '—' : time ? x.toFixed(2) : x.toFixed(2);

    // time labels
    text('runs', x0 - 6, labelsY, QUIET, 12, 'right');
    text('time →', x0 + (T * cw) / 2, 10, QUIET, 12, 'center');
    const every = T > 24 ? 5 : T > 12 ? 2 : 1;
    for (let t = 0; t < T; t += every)
      text(`t${t}`, x0 + t * cw + cw / 2, labelsY, QUIET, 11, 'center');

    // the grid
    const lit = new Set(inp.steps);
    for (let e = 0; e < M; e++) {
      const on = inp.runSelected[e];
      text(
        ens.runNames[e],
        x0 - 6,
        y0 + e * ch + ch / 2,
        on ? TEXT : QUIET,
        12,
        'right',
        on ? 800 : 600,
      );
      for (let t = 0; t < T; t++) {
        const v = table.grid[e][t];
        g.globalAlpha = on ? 1 : 0.32;
        g.fillStyle = cellColour(v, inp.dataMax);
        roundRect(g, x0 + t * cw + 1, y0 + e * ch + 1, cw - 2, ch - 2, 3);
        g.globalAlpha = 1;
        if (inp.showValues && cw >= 30 && !Number.isNaN(v))
          text(v.toFixed(2), x0 + t * cw + cw / 2, y0 + e * ch + ch / 2, TEXT, 10, 'center');
      }
    }
    // the shown steps: a frame around them; the current step: a white frame
    if (inp.steps.length) {
      const a = Math.min(...inp.steps);
      const b = Math.max(...inp.steps);
      g.strokeStyle = 'rgba(255,209,77,0.9)';
      g.lineWidth = 2;
      g.strokeRect(x0 + a * cw, y0 - 1, (b - a + 1) * cw, M * ch + 2);
    }
    g.strokeStyle = '#ffffff';
    g.lineWidth = 1.5;
    g.strokeRect(x0 + inp.time * cw + 0.5, y0 + 0.5, cw - 1, M * ch - 1);

    // δ column
    const dx = x0 + T * cw + 10 + colW + finalW;
    text('δ', dx + 12, labelsY, TF, 12, 'center');
    for (let e = 0; e < M; e++)
      text(inp.deltas[e].toFixed(1), dx + 12, y0 + e * ch + ch / 2, QUIET, 11, 'center');

    const finalText = (x: number) =>
      inp.finalIsTime && !Number.isNaN(x) ? `= ${x.toFixed(2)}` : `= ${fmt(x)}`;
    if (!inp.timeFirst) {
      // member first: the strip over the table, ρ at each step
      text(`over runs · ${runLabel(inp.rho)}`, x0 - 6, sy + stripH / 2, MF, 12, 'right', 800);
      g.strokeStyle = MF;
      g.lineWidth = 2;
      g.strokeRect(x0 - 1, sy - 1, T * cw + 2, stripH + 2);
      for (let t = 0; t < T; t++) {
        g.globalAlpha = lit.has(t) ? 1 : 0.35;
        g.fillStyle = cellColour(table.rowStrip[t], inp.stripMax);
        roundRect(g, x0 + t * cw + 1, sy + 1, cw - 2, stripH - 2, 3);
        g.globalAlpha = 1;
      }
      // its final value
      const fx = x0 + T * cw + 10;
      text(`over time · ${timeLabel(inp.sigma)}`, fx, 12, MF, 11, 'left', 800);
      g.fillStyle = cellColour(table.mf, inp.finalMax);
      roundRect(g, fx, sy + 1, 34, stripH - 2, 4);
      text(finalText(table.mf), fx + 40, sy + stripH / 2, TEXT, 13, 'left', 800);
    } else {
      // time first: the column beside the table, σ on each run
      const cx = x0 + T * cw + 10;
      text(`over time · ${timeLabel(inp.sigma)}`, cx, 14, TF, 11, 'left', 800);
      g.strokeStyle = TF;
      g.lineWidth = 2;
      g.strokeRect(cx - 1, y0 - 1, 50, M * ch + 2);
      for (let e = 0; e < M; e++) {
        const v = table.colStrip[e];
        g.globalAlpha = inp.runSelected[e] ? 1 : 0.3;
        g.fillStyle = cellColour(v, inp.stripMax);
        roundRect(g, cx + 1, y0 + e * ch + 1, 46, ch - 2, 3);
        g.globalAlpha = 1;
        if (inp.showValues && !Number.isNaN(v) && ch >= 18)
          text(v.toFixed(2), cx + 24, y0 + e * ch + ch / 2, TEXT, 10, 'center');
      }
      const fy = y0 + M * ch + 10;
      text(`over runs · ${runLabel(inp.rho)}`, cx - 8, fy + 10, TF, 11, 'right', 800);
      g.fillStyle = cellColour(table.tf, inp.finalMax);
      roundRect(g, cx + 1, fy, 46, 20, 4);
      text(finalText(table.tf), cx + 54, fy + 10, TEXT, 13, 'left', 800);
    }

    // MF / TF bars at this voxel and their gap Γ
    const top = y0;
    const hBar = M * ch;
    const scale = Math.max(inp.finalMax, Math.abs(table.mf) || 0, Math.abs(table.tf) || 0, 1e-6);
    const bar = (x: number, v: number, col: string, name: string) => {
      g.fillStyle = 'rgba(82,92,117,0.45)';
      g.fillRect(x, top, 16, hBar);
      if (!Number.isNaN(v)) {
        const hh = (Math.max(0, v) / scale) * hBar;
        g.fillStyle = col;
        g.fillRect(x, top + hBar - hh, 16, hh);
      }
      text(fmt(v), x + 8, top + hBar + 23, col, 10, 'center', 800);
      text(name, x + 8, top + hBar + 10, col, 11, 'center', 800);
    };
    bar(8, table.mf, MF, 'MF');
    bar(38, table.tf, TF, 'TF');
    const gap = table.tf - table.mf;
    text(
      `Γ ${Number.isNaN(gap) ? '—' : (gap >= 0 ? '+' : '') + gap.toFixed(2)}`,
      30,
      top + hBar + 38,
      TEXT,
      12,
      'center',
      800,
    );
  }
}

function roundRect(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  g.beginPath();
  g.roundRect(x, y, Math.max(w, 1), Math.max(h, 1), Math.min(r, w / 2, h / 2));
  g.fill();
}
