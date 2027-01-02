// colormaps.ts — the colour maps: a value 0..1 becomes a colour. One list for the volumes, the tables and
// the transfer-function preview, so every view reads the same way.
//
// The first five are the perceptually uniform maps of matplotlib (equal steps in value look like equal steps in
// colour, and they stay readable in greyscale and for colour-blind readers). Each is stored as evenly spaced
// colours and blended linearly between them.

export type ColormapName =
  | 'viridis'
  | 'magma'
  | 'inferno'
  | 'plasma'
  | 'cividis'
  | 'turbo'
  | 'coolwarm'
  | 'grays'
  | 'classic';

export const COLORMAPS: { id: ColormapName; label: string }[] = [
  { id: 'viridis', label: 'Viridis' },
  { id: 'magma', label: 'Magma' },
  { id: 'inferno', label: 'Inferno' },
  { id: 'plasma', label: 'Plasma' },
  { id: 'cividis', label: 'Cividis (colour-blind safe)' },
  { id: 'turbo', label: 'Turbo (rainbow)' },
  { id: 'coolwarm', label: 'Cool – warm (diverging)' },
  { id: 'grays', label: 'Grayscale' },
  { id: 'classic', label: 'Classic (blue – teal – yellow)' },
];

/** evenly spaced colours, low → high */
const STOPS: Record<Exclude<ColormapName, 'turbo'>, string[]> = {
  viridis: [
    '#440154',
    '#482576',
    '#414487',
    '#35608d',
    '#2a788e',
    '#21908c',
    '#22a884',
    '#43bf71',
    '#7ad151',
    '#bbdf27',
    '#fde725',
  ],
  magma: [
    '#000004',
    '#140e36',
    '#3b0f70',
    '#641a80',
    '#8c2981',
    '#b73779',
    '#de4968',
    '#f7705c',
    '#fe9f6d',
    '#fecf92',
    '#fcfdbf',
  ],
  inferno: [
    '#000004',
    '#160b39',
    '#420a68',
    '#6a176e',
    '#932667',
    '#bc3754',
    '#dd513a',
    '#f37819',
    '#fca50a',
    '#f6d746',
    '#fcffa4',
  ],
  plasma: [
    '#0d0887',
    '#41049d',
    '#6a00a8',
    '#8f0da4',
    '#b12a90',
    '#cc4678',
    '#e16462',
    '#f1844b',
    '#fca636',
    '#fcce25',
    '#f0f921',
  ],
  cividis: [
    '#00204d',
    '#00336f',
    '#39486b',
    '#575c6d',
    '#707173',
    '#8a8779',
    '#a69d75',
    '#c4b56c',
    '#e4cf5b',
    '#ffea46',
  ],
  // Moreland's diverging map: blue below the middle, red above, light grey at the middle
  coolwarm: [
    '#3b4cc0',
    '#6282ea',
    '#8db0fe',
    '#b8d0f9',
    '#dddddd',
    '#f5c4ad',
    '#f49a7b',
    '#de604d',
    '#b40426',
  ],
  grays: ['#000000', '#ffffff'],
  // the Unity viewer's map
  classic: ['#1a1f73', '#1aa6a6', '#ffe640'],
};

const hex = (s: string): number[] => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));

/** Turbo (Google's improved rainbow), from its published polynomial fit. */
function turbo(x: number): number[] {
  const x2 = x * x;
  const x3 = x2 * x;
  const x4 = x2 * x2;
  const x5 = x4 * x;
  const r =
    0.13572138 +
    4.6153926 * x -
    42.66032258 * x2 +
    132.13108234 * x3 -
    152.94239396 * x4 +
    59.28637943 * x5;
  const g =
    0.09140261 +
    2.19418839 * x +
    4.84296658 * x2 -
    14.18503333 * x3 +
    4.27729857 * x4 +
    2.82956604 * x5;
  const b =
    0.1066733 +
    12.64194608 * x -
    60.58204836 * x2 +
    110.36276771 * x3 -
    89.90310912 * x4 +
    27.34824973 * x5;
  return [r, g, b].map((c) => 255 * Math.min(1, Math.max(0, c)));
}

function colourAt(name: ColormapName, t: number): number[] {
  if (name === 'turbo') return turbo(t);
  const stops = STOPS[name] ?? STOPS.viridis;
  const x = t * (stops.length - 1);
  const i = Math.min(Math.floor(x), stops.length - 2);
  const a = hex(stops[i]);
  const b = hex(stops[i + 1]);
  return a.map((c, k) => c + (b[k] - c) * (x - i));
}

export const LUT_SIZE = 256;
const tables = new Map<string, Uint8Array>();

/** The map as 256 colours (RGBA bytes, low → high), built once per map. */
export function colormapBytes(name: ColormapName, reversed = false): Uint8Array {
  const key = `${name}|${reversed}`;
  let out = tables.get(key);
  if (!out) {
    out = new Uint8Array(LUT_SIZE * 4);
    for (let i = 0; i < LUT_SIZE; i++) {
      const t = i / (LUT_SIZE - 1);
      const c = colourAt(name, reversed ? 1 - t : t);
      out[i * 4] = Math.round(c[0]);
      out[i * 4 + 1] = Math.round(c[1]);
      out[i * 4 + 2] = Math.round(c[2]);
      out[i * 4 + 3] = 255;
    }
    tables.set(key, out);
  }
  return out;
}

/** The colour of value t (0..1) as [r, g, b] bytes. */
export function sampleColormap(name: ColormapName, reversed: boolean, t: number): number[] {
  const lut = colormapBytes(name, reversed);
  const i = Math.round(Math.min(1, Math.max(0, t)) * (LUT_SIZE - 1)) * 4;
  return [lut[i], lut[i + 1], lut[i + 2]];
}
