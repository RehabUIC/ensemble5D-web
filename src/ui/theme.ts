// theme.ts — the page's colours, derived from the colour map in use (the reasons are in DESIGN_DECISIONS.txt):
//   · the background sits at the colour map's low end: dark when low values are dark, light when they are light
//     (a reversed map). Low values are drawn transparent, so they fade into the background and more data always
//     means more contrast with it. It is nearly neutral (a trace of the low end's hue), so it does not shift how
//     the data's colours are seen.
//   · the accent (what is selected, the big volume's box, the route frame) takes a hue the colour map does not
//     use, so a highlight is never mistaken for a data value. A map that uses every hue (a rainbow) gets a
//     neutral accent; a map with no hue (grayscale) keeps amber.
//   · panels, fields, edges and text are steps of lightness from the background, in the same faint tint.
// The colours of things with their own meaning (runs, cores, axes, TIME FIRST / MEMBER FIRST) do not change with
// the map; only the two route colours have a darker variant for the light theme.
// Colour maths: CIELAB (D65) and its polar form LCh; a colour outside the screen's range loses chroma until it fits.
import { LUT_SIZE, colormapBytes, type ColormapName } from '../render/colormaps';

export interface Theme {
  dark: boolean;
  /** the accent's hue in degrees (CIELAB), null = neutral */
  accentHue: number | null;
  bg: string;
  panel: string;
  panelSolid: string;
  card: string;
  field: string;
  edge: string;
  btn: string;
  btnEdge: string;
  text: string;
  quiet: string;
  dim: string;
  accent: string;
  accentText: string;
  /** behind a label that stands on the picture */
  halo: string;
  tf: string;
  mf: string;
  /** the small volumes' boxes */
  outline: string;
  /** the floor grid under the big volume */
  grid: [number, number, number];
  // as [r, g, b] bytes, for what is painted on a canvas
  panelRgb: number[];
  textRgb: number[];
  quietRgb: number[];
}

// ---------------------------------------------------------------- colour maths
const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const WHITE = [0.95047, 1, 1.08883];
const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 / 116) * t + 16 / 116);
const fInv = (t: number) => (t > 6 / 29 ? t ** 3 : (t - 16 / 116) / (24389 / 27 / 116));

/** [r, g, b] bytes → CIELAB [L*, a*, b*]. */
export function rgbToLab(rgb: number[]): [number, number, number] {
  const [r, g, b] = rgb.map((c) => toLinear(c / 255));
  const x = f((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / WHITE[0]);
  const y = f((0.2126729 * r + 0.7151522 * g + 0.072175 * b) / WHITE[1]);
  const z = f((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / WHITE[2]);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/** LCh → [r, g, b] bytes, or null when the screen cannot show it. */
function lchToRgbExact(L: number, C: number, hDeg: number): number[] | null {
  const h = (hDeg * Math.PI) / 180;
  const fy = (L + 16) / 116;
  const x = WHITE[0] * fInv(fy + (C * Math.cos(h)) / 500);
  const y = WHITE[1] * fInv(fy);
  const z = WHITE[2] * fInv(fy - (C * Math.sin(h)) / 200);
  const lin = [
    3.2404542 * x - 1.5371385 * y - 0.4985314 * z,
    -0.969266 * x + 1.8760108 * y + 0.041556 * z,
    0.0556434 * x - 0.2040259 * y + 1.0572252 * z,
  ];
  if (lin.some((c) => c < -1e-4 || c > 1 + 1e-4)) return null;
  return lin.map((c) => Math.round(toSrgb(Math.min(1, Math.max(0, c))) * 255));
}

/** LCh → [r, g, b] bytes; too vivid for the screen = the same lightness and hue with less chroma. */
export function lchToRgb(L: number, C: number, h: number): number[] {
  for (let c = C; c > 0; c -= 1) {
    const rgb = lchToRgbExact(L, c, h);
    if (rgb) return rgb;
  }
  return lchToRgbExact(L, 0, h) ?? [0, 0, 0];
}

const css = (rgb: number[], a = 1) =>
  a === 1 ? `rgb(${rgb.join(',')})` : `rgba(${rgb.join(',')},${a})`;

// ---------------------------------------------------------------- reading the colour map
const SAMPLES = 128;
const END = 16; // samples that count as an end of the map
/** a hue counts as used when it holds this share of the map's chroma (less than one sample: any colour counts) */
const USED_SHARE = 0.004;
/** the accent needs a free arc of hues at least this wide (degrees), else it is neutral */
const MIN_GAP = 60;
const AMBER = 80;

/** What the theme reads off a colour map: its two ends' lightness, the low end's hue, the widest unused hue arc. */
export function colormapTraits(name: ColormapName, reversed: boolean) {
  const lut = colormapBytes(name, reversed);
  const lab = Array.from({ length: SAMPLES }, (_, k) => {
    const i = Math.round((k / (SAMPLES - 1)) * (LUT_SIZE - 1)) * 4;
    return rgbToLab([lut[i], lut[i + 1], lut[i + 2]]);
  });
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const low = lab.slice(0, END);
  const high = lab.slice(-END);
  const lowA = mean(low.map((c) => c[1]));
  const lowB = mean(low.map((c) => c[2]));

  // how much of the map's chroma lies at each hue (36 arcs of 10°)
  const BINS = 36;
  const use = new Array<number>(BINS).fill(0);
  let total = 0;
  for (const [, a, b] of lab) {
    const chroma = Math.hypot(a, b);
    if (chroma < 12) continue; // near grey: no hue to speak of
    const hue = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
    use[Math.floor(hue / 10) % BINS] += chroma;
    total += chroma;
  }
  // the widest run of unused arcs, around the circle
  let gap = { start: 0, length: 0 };
  if (total > 0) {
    const free = use.map((u) => u / total < USED_SHARE);
    for (let s = 0; s < BINS; s++) {
      if (!free[s] || free[(s + BINS - 1) % BINS]) continue; // a run starts after a used arc
      let n = 0;
      while (n < BINS && free[(s + n) % BINS]) n++;
      if (n > gap.length) gap = { start: s, length: n };
    }
  }
  return {
    lowL: mean(low.map((c) => c[0])),
    highL: mean(high.map((c) => c[0])),
    lowHue: ((Math.atan2(lowB, lowA) * 180) / Math.PI + 360) % 360,
    lowChroma: Math.hypot(lowA, lowB),
    /** false = a map without hue (grayscale) */
    hasHue: total > 0,
    gapWidth: gap.length * 10,
    gapCentre: (gap.start * 10 + gap.length * 5) % 360,
  };
}

// ---------------------------------------------------------------- the theme
const themes = new Map<string, Theme>();

/** The page's colours for a colour map (built once per map). */
export function themeFor(name: ColormapName, reversed: boolean): Theme {
  const key = `${name}|${reversed}`;
  let t = themes.get(key);
  if (!t) themes.set(key, (t = buildTheme(name, reversed)));
  return t;
}

function buildTheme(name: ColormapName, reversed: boolean): Theme {
  const m = colormapTraits(name, reversed);
  // light only when the low values are really light (a reversed sequential map), not when both ends are dark
  const dark = !(m.lowL > 60 && m.lowL > m.highL);
  // the surfaces: lightness steps from the background, with a trace of the low end's hue
  const hue = m.lowChroma > 8 ? m.lowHue : 265;
  const tint = m.lowChroma > 8 ? 1 : 0.4;
  const step = (Ldark: number, Llight: number, chroma: number) =>
    lchToRgb(dark ? Ldark : Llight, chroma * tint, hue);
  const bg = step(12, 93, 5);
  const panel = step(7, 98, 4);
  const card = step(5, 99, 3);
  const text = step(97, 10, 2);
  const quiet = step(78, 36, 6);

  // the accent: the middle of the widest arc of hues the map leaves free
  const accentHue = !m.hasHue ? AMBER : m.gapWidth >= MIN_GAP ? m.gapCentre : null;
  const accentL = dark ? 75 : 48;
  const accent = accentHue === null ? step(96, 14, 0) : lchToRgb(accentL, 62, accentHue);
  const accentIsLight = rgbToLab(accent)[0] > 60;

  return {
    dark,
    accentHue,
    bg: css(bg),
    panel: css(panel, 0.92),
    panelSolid: css(panel),
    card: css(card, 0.94),
    field: css(step(17, 90, 7)),
    edge: css(step(28, 72, 8)),
    btn: css(step(13, 96, 10)),
    btnEdge: css(step(72, 42, 22), 0.9),
    text: css(text),
    quiet: css(quiet),
    dim: css(step(42, 68, 10)),
    accent: css(accent),
    accentText: accentIsLight ? '#16130a' : '#ffffff',
    halo: dark ? '#000' : '#fff',
    tf: dark ? '#ff9f43' : '#b45309',
    mf: dark ? '#4fb3ff' : '#0b69b8',
    outline: css(step(72, 42, 30)),
    grid: dark ? [0.55, 0.65, 0.8] : [0.2, 0.25, 0.35],
    panelRgb: card,
    textRgb: text,
    quietRgb: quiet,
  };
}

/** Put the theme on the page (the CSS variables of style.css). */
export function applyTheme(t: Theme, el: HTMLElement = document.documentElement): void {
  const vars: Record<string, string> = {
    '--bg': t.bg,
    '--panel': t.panel,
    '--panel-solid': t.panelSolid,
    '--card': t.card,
    '--field': t.field,
    '--edge': t.edge,
    '--btn': t.btn,
    '--btn-edge': t.btnEdge,
    '--text': t.text,
    '--quiet': t.quiet,
    '--dim': t.dim,
    '--accent': t.accent,
    '--accent-text': t.accentText,
    '--frame': t.accent,
    '--halo': t.halo,
    '--tf': t.tf,
    '--mf': t.mf,
  };
  for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v);
  el.style.colorScheme = t.dark ? 'dark' : 'light';
}
