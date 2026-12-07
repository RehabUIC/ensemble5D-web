// state.ts — every setting of the viewer, with the same defaults as the Unity app.
import type { Ensemble } from '../data/ensemble';
import type { DeltaSettings } from '../stats/slide';
import { noDelta } from '../stats/slide';
import type { RunOp, TimeOp } from '../stats/ops';
import type { ColormapName } from '../render/colormaps';

export type TimelineMode = 'current' | 'all' | 'range';
/**
 * How a volume is drawn: composite (direct volume rendering), mip (maximum intensity projection),
 * iso (a lit isosurface), shells (see-through isosurfaces).
 */
export type VolumeStyle = 'composite' | 'mip' | 'iso' | 'shells';
export type ColorBy = 'value' | 'run' | 'time';
/** what the big volume shows in the analytical view: the gap, or one route's final result */
export type GapView = 'gap' | 'tf' | 'mf';

export interface Core {
  id: number;
  /** 1..4: its colour and its label "core n" */
  number: number;
  /** the picked voxel */
  voxel: [number, number, number];
}

export interface ViewState {
  /** the runs moved (shift + turn) so their bone matches run 1's first frame (Unity's ALIGNMENT) */
  alignOn: boolean;
  /** the move of every run, in words */
  alignReport: string;
  /** +1 whenever the data itself changes (the alignment): everything derived from it starts again */
  dataVersion: number;
  // --- data
  dataset: string;
  // --- runs and time
  runSelected: boolean[];
  timelineMode: TimelineMode;
  /** the current time step */
  time: number;
  rangeFrom: number;
  rangeTo: number;
  // --- statistics (the Over Runs / Over Time cards)
  overRuns: RunOp;
  overTime: TimeOp;
  /** the order of the two cards: member first (Over Runs, then Over Time) or time first */
  timeFirst: boolean;
  /** TF − MF on: the big volume shows the order gap */
  showGap: boolean;
  fracH: number;
  showStats: boolean;
  /** size of the small volumes, as a share of the big one */
  statSize: number;
  /** the Reading card: what the big volume's statistic shows, in words */
  showReading: boolean;
  // --- analytical view (two independent routes)
  analytical: boolean;
  mfRho: RunOp;
  mfSigma: TimeOp;
  tfSigma: TimeOp;
  tfRho: RunOp;
  /** "one run": the run each route's Over Runs card uses (member first / time first) */
  oneRun: number;
  oneRunTF: number;
  gapView: GapView;
  /** the Analysis tab's question: −1 none, 0..6 the presets, 7 the per-voxel timing question */
  question: number;
  /** a preset's operations (shared by both routes), its order and whether it shows the gap */
  qRho: RunOp;
  qSigma: TimeOp;
  qMemberFirst: boolean;
  qShowGap: boolean;
  /** hide noise: the dead band |V| < θ */
  useTheta: boolean;
  /** κ̂ / δ̂ / residual energy: the picked voxel, or every voxel within this radius */
  fitRadius: number;
  /** the Bento box view: one volume per run */
  bento: boolean;
  delta: DeltaSettings;
  deltaNote: string;
  /** where the current δ came from: the δ card's title (δ = 0 / κ / auto / manual) */
  deltaSource: 'none' | 'kappa' | 'auto' | 'manual';
  // --- look: the render mode
  style: VolumeStyle;
  colorBy: ColorBy;
  // --- look: the transfer function (value → colour and opacity)
  colormap: ColormapName;
  colormapReversed: boolean;
  /** the colour range's top, as a share of the full scale (the data's max, or a statistic's own peak) */
  brightAt: number;
  /** the opacity ramp on the colour range: invisible at From, full at To */
  opacityFrom: number;
  opacityTo: number;
  /** the ramp's curve: 1 = straight, above 1 keeps low values fainter */
  opacityGamma: number;
  /** overall opacity (the density) */
  opacity: number;
  transparencyByValue: boolean;
  /** boundary emphasis: opacity follows the gradient, so even regions fade and boundaries stay */
  edgeEmphasis: number;
  /** the iso level of the isosurface and the shells, as a share of the max */
  solidLevel: number;
  // --- look: lighting (Blinn-Phong)
  shading: number;
  ambient: number;
  diffuse: number;
  specular: number;
  shininess: number;
  /** the key light's direction, in degrees from the viewer: 0, 0 = a headlight */
  lightAzimuth: number;
  lightElevation: number;
  // --- look: depth cues
  depthFade: number;
  silhouette: number;
  // --- look: sampling quality
  /** samples per voxel along a ray (2 = the sampling theorem's minimum for a clean picture) */
  sampleRate: number;
  /** tricubic instead of trilinear interpolation (composite, MIP) */
  cubic: boolean;
  /** each pixel's ray starts at its own offset: banding becomes fine grain */
  jitter: boolean;
  /** half the sampling rate while the volume turns */
  adaptiveQuality: boolean;
  // --- data options
  windowOn: boolean;
  windowLo: number;
  windowHi: number;
  showCropBox: boolean;
  crop: { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number };
  // --- motion
  showTrail: boolean;
  trailLength: number;
  trailEndSize: number;
  showDirection: boolean;
  // --- turning the volume
  yaw: number;
  pitch: number;
  turnBothAxes: boolean;
  initialRot: { x: number; y: number; z: number };
  // --- cores
  cores: Core[];
  activeCore: number | null;
  /** the active core is activated (clicked): its arrows show, it can be dragged or deleted */
  armed: boolean;
  /** the slice guides: flat cuts through the activated core's voxel, beside the big volume */
  sliceGuides: boolean;
  // --- tables
  valueLabels: 'off' | 'always';
  /** the raw table behind the aligned one: depth (share of the volume's depth), height (rows up) */
  rawTableDepth: number;
  rawTableHeight: number;
  /** how see-through the aligned table is while the raw table stands behind it (0 = solid) */
  newTableTransparency: number;
  // --- panels
  settingsOpen: boolean;
  settingsTab: 'settings' | 'analysis' | 'data';
}

/** The settings a preset changes: the render mode, the opacity curve, the lighting and the depth cues. */
export type LookPreset = Pick<
  ViewState,
  | 'style'
  | 'opacity'
  | 'opacityFrom'
  | 'opacityTo'
  | 'opacityGamma'
  | 'edgeEmphasis'
  | 'shading'
  | 'ambient'
  | 'diffuse'
  | 'specular'
  | 'shininess'
  | 'lightAzimuth'
  | 'lightElevation'
  | 'depthFade'
  | 'silhouette'
>;

const KEY_LIGHT = { lightAzimuth: -42, lightElevation: 48 }; // upper left, in front
export const LOOK_PRESETS: Record<'balanced' | 'density' | 'boundaries', LookPreset> = {
  // lit direct volume rendering: the starting look
  balanced: {
    style: 'composite',
    opacity: 1,
    opacityFrom: 0,
    opacityTo: 1,
    opacityGamma: 1,
    edgeEmphasis: 0,
    shading: 0.75,
    ambient: 0.45,
    diffuse: 0.7,
    specular: 0.35,
    shininess: 32,
    ...KEY_LIGHT,
    depthFade: 0.3,
    silhouette: 0,
  },
  // unlit emission and absorption (a glowing fog): how much is there, without surface cues
  density: {
    style: 'composite',
    opacity: 1,
    opacityFrom: 0,
    opacityTo: 1,
    opacityGamma: 1,
    edgeEmphasis: 0,
    shading: 0,
    ambient: 0.45,
    diffuse: 0.7,
    specular: 0.35,
    shininess: 32,
    ...KEY_LIGHT,
    depthFade: 0,
    silhouette: 0,
  },
  // boundaries only: even regions fade, the surfaces between regions are lit and outlined
  boundaries: {
    style: 'composite',
    opacity: 1.6,
    opacityFrom: 0.05,
    opacityTo: 1,
    opacityGamma: 1.2,
    edgeEmphasis: 0.8,
    shading: 1,
    ambient: 0.35,
    diffuse: 0.8,
    specular: 0.5,
    shininess: 48,
    ...KEY_LIGHT,
    depthFade: 0.5,
    silhouette: 0.35,
  },
};

export function initialState(ens: Ensemble, dataset: string): ViewState {
  const { M, T } = ens;
  const start: ViewState = {
    dataset,
    alignOn: false,
    alignReport: 'Not computed yet. Press Compute, or switch the alignment on.',
    dataVersion: 0,
    runSelected: new Array(M).fill(true),
    timelineMode: 'current',
    time: 0,
    rangeFrom: 0,
    rangeTo: T - 1,
    overRuns: 'none',
    overTime: 'none',
    timeFirst: false,
    showGap: false,
    fracH: 0.5,
    showStats: true,
    statSize: 0.2,
    showReading: true,
    analytical: false,
    mfRho: 'mean',
    mfSigma: 'max',
    tfSigma: 'max',
    tfRho: 'mean',
    oneRun: 0,
    oneRunTF: 0,
    gapView: 'gap',
    question: -1,
    qRho: 'mean',
    qSigma: 'max',
    qMemberFirst: true,
    qShowGap: true,
    useTheta: true,
    fitRadius: 0,
    bento: false,
    delta: noDelta(M, ens.params),
    deltaNote: '',
    deltaSource: 'none',
    colorBy: 'value',
    colormap: 'viridis',
    colormapReversed: false,
    brightAt: 0.5,
    transparencyByValue: true,
    solidLevel: 0.5,
    sampleRate: 2,
    cubic: false,
    jitter: true,
    adaptiveQuality: true,
    ...LOOK_PRESETS.balanced,
    windowOn: false,
    windowLo: ens.meta.data_min,
    windowHi: ens.meta.data_max,
    showCropBox: false,
    crop: { x0: 0, x1: 1, y0: 0, y1: 1, z0: 0, z1: 1 },
    showTrail: false,
    trailLength: 3,
    trailEndSize: 0.5,
    showDirection: false,
    yaw: 0,
    pitch: 0,
    turnBothAxes: false,
    initialRot: { x: 0, y: 0, z: 0 },
    cores: [],
    activeCore: null,
    armed: false,
    sliceGuides: true,
    valueLabels: 'off',
    rawTableDepth: 0.22,
    rawTableHeight: 18,
    newTableTransparency: 0,
    settingsOpen: true,
    settingsTab: 'settings',
  };
  // a data set may open with its own settings (meta.json "view", e.g. lung119: Unity's lung window)
  return { ...start, ...(ens.meta.view ?? {}) };
}

/** The Analysis tab shows a question (a preset or the Analytical view): the answer replaces the data. */
export const questionMode = (s: ViewState): boolean => s.analytical || s.question >= 0;

/** One route's two operations, and the run its "one run" reads. */
export interface RouteOps {
  rho: RunOp;
  sigma: TimeOp;
  oneRun: number;
}
/** The statistic on the big volume: one route's result or the order gap TF − MF. */
export type ShownStatistic =
  ({ kind: 'route'; order: 'mf' | 'tf' } & RouteOps) | { kind: 'gap'; tf: RouteOps; mf: RouteOps };

/** Which statistic the big volume shows (as app.ts, mainStageOf); null while it shows the data itself. */
export function shownStatistic(s: ViewState): ShownStatistic | null {
  if (s.bento) return null;
  const pick = (tf: RouteOps, mf: RouteOps): ShownStatistic =>
    s.gapView === 'tf'
      ? { kind: 'route', order: 'tf', ...tf }
      : s.gapView === 'mf'
        ? { kind: 'route', order: 'mf', ...mf }
        : { kind: 'gap', tf, mf };
  if (s.analytical)
    return pick(
      { rho: s.tfRho, sigma: s.tfSigma, oneRun: s.oneRunTF },
      { rho: s.mfRho, sigma: s.mfSigma, oneRun: s.oneRun },
    );
  if (s.question >= 0) {
    // a preset question: one pair of operations for both routes
    const ops: RouteOps = { rho: s.qRho, sigma: s.qSigma, oneRun: s.oneRun };
    if (s.qShowGap) return pick(ops, ops);
    return { kind: 'route', order: s.qMemberFirst ? 'mf' : 'tf', ...ops };
  }
  if (!s.showStats) return null;
  const ops: RouteOps = { rho: s.overRuns, sigma: s.overTime, oneRun: s.oneRun };
  if (s.showGap) return { kind: 'gap', tf: ops, mf: ops };
  // colour by run / time and the trail show the data, not the statistic
  if (s.colorBy !== 'value' || s.showTrail) return null;
  return { kind: 'route', order: s.timeFirst ? 'tf' : 'mf', ...ops };
}

/** The selected runs, in order. */
export const litRuns = (s: ViewState): number[] =>
  s.runSelected.flatMap((on, e) => (on ? [e] : []));

/** The shown time steps, in order. */
export function litSteps(s: ViewState, T: number): number[] {
  if (s.timelineMode === 'current') return [s.time];
  if (s.timelineMode === 'all') return Array.from({ length: T }, (_, t) => t);
  const a = Math.min(s.rangeFrom, s.rangeTo);
  const b = Math.max(s.rangeFrom, s.rangeTo);
  return Array.from({ length: b - a + 1 }, (_, k) => a + k);
}

export const CORE_COLOURS = ['#4df2ff', '#ff6be6', '#9eff4d', '#ffa338'];
export const RUN_PALETTE = [
  '#facc40',
  '#4dbff2',
  '#f27359',
  '#73d973',
  '#bf8cf2',
  '#fa99cc',
  '#59e6cc',
  '#ffa633',
  '#b3d94d',
  '#99b3ff',
];
export const runColour = (e: number): string => RUN_PALETTE[e % RUN_PALETTE.length];
export const MAX_CORES = 4;
