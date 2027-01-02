// settingsPanel.ts — the panel on the right with three tabs: Settings (the look), Analysis (the data view,
// the questions and their answers) and Data. Every row is bound to one setting.
//
// The look, in the order a volume is drawn: the render mode, the transfer function (value → colour and opacity),
// the lighting, the depth cues and the sampling quality. Rows that do nothing in the chosen mode are hidden.
import type { Store } from '../app/store';
import { LOOK_PRESETS, type ColorBy, type ViewState, type VolumeStyle } from '../app/state';
import { COLORMAPS } from '../render/colormaps';
import type { Ensemble } from '../data/ensemble';
import { DATASETS } from '../data/loadEnsemble';
import type { Questions } from '../stats/questions';
import { analysisTab, type AnalysisActions } from './analysisTab';
import {
  check,
  choices,
  custom,
  dropdown,
  group,
  note,
  rangeSlider,
  section,
  slider,
  when,
  type Control,
} from './controls';
import { h } from './dom';
import { transferPreview, type ScaleData } from './transferPreview';

export interface PanelActions extends AnalysisActions {
  resetTurn: () => void;
  fitView: () => void;
  /** finds the move of every run (applies it when the alignment is on) */
  computeAlignment: () => void;
}

const MODE_NOTES: Record<VolumeStyle, string> = {
  composite: 'Direct volume rendering: every value adds its colour and opacity along the ray.',
  mip:
    'Maximum intensity projection: each pixel shows the largest value along its ray. ' +
    'Values above the colour range top all look alike: raise it to tell them apart.',
  iso: 'A lit surface where the value reaches the iso level.',
  shells: 'Every crossing of the iso level as a see-through shell.',
};

export function createSettingsPanel(
  store: Store<ViewState>,
  ens: Ensemble,
  act: PanelActions,
  questions: Questions,
) {
  const pct = (v: number) => `${Math.round(v * 100)} %`;
  const tabNames = [
    ['settings', 'Settings'],
    ['analysis', 'Analysis'],
    ['data', 'Data'],
  ] as const;
  const tabBtns = tabNames.map(([id, label]) =>
    h('button', { class: 'btn', onclick: () => store.set({ settingsTab: id }) }, label),
  );
  const content = h('div', { class: 'content' });
  const root = h('div', { class: 'settings' }, h('div', { class: 'tabs' }, ...tabBtns), content);

  const style = (v: VolumeStyle, label: string) => ({
    label,
    onClick: () => store.set({ style: v }),
    isOn: (s: ViewState) => s.style === v,
  });
  // a preset is lit while every setting it changes still has its value
  const preset = (name: keyof typeof LOOK_PRESETS, label: string) => ({
    label,
    onClick: () => store.set(LOOK_PRESETS[name]),
    isOn: (s: ViewState) =>
      Object.entries(LOOK_PRESETS[name]).every(([k, v]) => s[k as keyof ViewState] === v),
  });
  const composite = (s: ViewState) => s.style === 'composite';
  const projected = (s: ViewState) => s.style === 'composite' || s.style === 'mip';
  const surfaces = (s: ViewState) => s.style === 'iso' || s.style === 'shells';
  const lit = (s: ViewState) => s.style !== 'mip' && (surfaces(s) || s.shading > 0);
  const preview = transferPreview();
  const colour = (v: ColorBy, label: string) => ({
    label,
    onClick: () => store.set({ colorBy: v }),
    isOn: (s: ViewState) => s.colorBy === v,
  });
  const lo = ens.meta.data_min;
  const hi = ens.meta.data_max;
  // CROP: one slider per axis, left knob = from, right knob = to
  const cropRange = (axis: 'x' | 'y' | 'z', name: string) =>
    rangeSlider(
      (s) => [s.crop[`${axis}0`], s.crop[`${axis}1`]],
      (a, b) => store.set((s) => ({ crop: { ...s.crop, [`${axis}0`]: a, [`${axis}1`]: b } })),
      (a, b) => `${name} ${pct(a)} – ${pct(b)}`,
      0,
      1,
      0.01,
    );
  // INITIAL OFFSET: −90 / +90 / Reset per axis; the label shows the angle the axis stands at (as in Unity)
  const wrap = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;
  const offset = (axis: 'x' | 'y' | 'z', name: string) =>
    choices(
      [
        {
          label: '−90',
          onClick: () =>
            store.set((s) => ({
              initialRot: { ...s.initialRot, [axis]: wrap(s.initialRot[axis] - 90) },
            })),
        },
        {
          label: '+90',
          onClick: () =>
            store.set((s) => ({
              initialRot: { ...s.initialRot, [axis]: wrap(s.initialRot[axis] + 90) },
            })),
        },
        {
          label: 'Reset',
          onClick: () => store.set((s) => ({ initialRot: { ...s.initialRot, [axis]: 0 } })),
        },
      ],
      (s) => `Rot ${name}   ${Math.round(s.initialRot[axis])}°`,
    );

  // the move of every run, in words (updates as it is computed)
  const reportEl = h('div', { class: 'note align-report' });
  const alignReport: Control = {
    el: reportEl,
    sync: (s) => {
      if (reportEl.textContent !== s.alignReport) reportEl.textContent = s.alignReport;
    },
  };

  const settingsTab: Control[] = [
    // VIEW MODE: Desktop (this screen as it is), HeadCAVE (head tracking and passive stereo), VR (later)
    section('View mode'),
    dropdown(
      'View mode',
      [
        { value: 'desktop', label: 'Desktop' },
        { value: 'headcave', label: 'HeadCAVE' },
        { value: 'vr', label: 'VR (coming later)', disabled: true },
      ],
      (s) => s.viewMode,
      (v) => store.set({ viewMode: v as ViewState['viewMode'] }),
    ),
    group(
      (s) => s.viewMode === 'headcave',
      [
        dropdown(
          'Monitor (this tab)',
          [
            { value: 'center', label: 'Center' },
            { value: 'left', label: 'Left' },
            { value: 'right', label: 'Right' },
          ],
          (s) => s.monitor,
          (v) => store.set({ monitor: v as ViewState['monitor'] }),
        ),
        slider(store, 'monitorAngle', (v) => `Monitor angle ${v.toFixed(1)}°`, 0, 90, 0.1),
        check(store, 'headTracking', 'Head tracking'),
        dropdown(
          'Head tracker',
          [
            { value: 'webcam', label: 'Webcam' },
            { value: 'realsense', label: 'RealSense (L515 / D435)' },
          ],
          (s) => s.headSource,
          (v) => store.set({ headSource: v as ViewState['headSource'] }),
        ),
        note((s) => s.headStatus),
        check(store, 'stereo', 'Stereo (row-interleaved, for passive 3D monitors)'),
        slider(store, 'eyeDistance', (v) => `Eye distance ${Math.round(v)} mm`, 0, 64, 1),
      ],
    ),
    section('Statistic volumes'),
    check(store, 'showStats', 'Over Runs / Over Time volumes'),
    slider(store, 'statSize', (v) => `Their size ${pct(v)} of the main volume`, 0.2, 1, 0.01),
    check(store, 'showReading', 'Reading card: what the statistic shows, in words'),
    // ---- the look
    section('Rendering'),
    choices(
      [
        style('composite', 'Composite'),
        style('mip', 'MIP'),
        style('iso', 'Isosurface'),
        style('shells', 'Shells'),
      ],
      'Render mode',
    ),
    note((s) => MODE_NOTES[s.style]),
    ...when(
      composite,
      choices(
        [
          preset('balanced', 'Balanced'),
          preset('density', 'Density'),
          preset('boundaries', 'Boundaries'),
        ],
        'Preset',
      ),
    ),
    // VALUE MEANS: Presence = the data as scanned; Velocity = how fast the tissue moves there (every volume,
    // statistic and core table then shows speed), with arrows for the direction; Travel = how far it has moved
    // since the first time step (the most anywhere = brightest)
    section('Value means'),
    choices(
      [
        {
          label: 'Presence',
          onClick: () => store.set({ valueMeans: 'presence' }),
          isOn: (s: ViewState) => s.valueMeans === 'presence',
        },
        {
          label: 'Velocity',
          onClick: () => store.set({ valueMeans: 'velocity' }),
          isOn: (s: ViewState) => s.valueMeans === 'velocity',
        },
        {
          label: 'Travel',
          onClick: () => store.set({ valueMeans: 'travel' }),
          isOn: (s: ViewState) => s.valueMeans === 'travel',
        },
      ],
      'Value means',
    ),
    group((s) => s.valueMeans === 'velocity', [
      check(store, 'showArrows', 'Show arrows (the way the tissue moves)'),
    ]),
    group((s) => s.valueMeans !== 'presence', [note((s) => s.velocityNote)]),
    section('Colour'),
    choices([colour('value', 'Value'), colour('run', 'Run'), colour('time', 'Time')], 'Colour by'),

    section('Transfer function'),
    preview,
    dropdown(
      'Colour map',
      COLORMAPS.map((m) => ({ value: m.id, label: m.label })),
      (s) => s.colormap,
      (v) => store.set({ colormap: v }),
    ),
    check(store, 'colormapReversed', 'Reverse the colour map'),
    slider(store, 'brightAt', (v) => `Colour range top ${pct(v)} of the scale`, 0.05, 1, 0.01),
    ...when(
      projected,
      rangeSlider(
        (s) => [s.opacityFrom, s.opacityTo],
        (a, b) => store.set({ opacityFrom: a, opacityTo: b }),
        (a, b) => `Opacity ramp ${pct(a)} – ${pct(b)}`,
        0,
        1,
        0.01,
      ),
      ...when(
        (s) => s.transparencyByValue,
        slider(store, 'opacityGamma', (v) => `Opacity curve γ ${v.toFixed(2)}`, 0.25, 4, 0.05),
      ),
      check(store, 'transparencyByValue', 'Opacity follows the value'),
    ),
    ...when(
      (s) => s.style !== 'iso',
      slider(store, 'opacity', (v) => `Density ${v.toFixed(2)} (overall opacity)`, 0.01, 3, 0.01),
    ),
    ...when(
      composite,
      slider(store, 'edgeEmphasis', (v) => `Boundary emphasis ${v.toFixed(2)}`, 0, 1, 0.01),
    ),
    ...when(
      surfaces,
      slider(store, 'solidLevel', (v) => `Iso level ${pct(v)} of the max`, 0.05, 1, 0.01),
    ),

    ...when(
      (s) => s.style !== 'mip',
      section('Lighting'),
      ...when(
        composite,
        slider(store, 'shading', (v) => `Shading ${v.toFixed(2)} (0 = unlit)`, 0, 1, 0.01),
      ),
      ...when(
        lit,
        slider(store, 'ambient', (v) => `Ambient ${v.toFixed(2)}`, 0, 1, 0.01),
        slider(store, 'diffuse', (v) => `Diffuse ${v.toFixed(2)}`, 0, 1, 0.01),
        slider(store, 'specular', (v) => `Specular ${v.toFixed(2)}`, 0, 1, 0.01),
        slider(store, 'shininess', (v) => `Shininess ${Math.round(v)}`, 2, 128, 1),
        slider(store, 'lightAzimuth', (v) => `Light azimuth ${Math.round(v)}°`, -180, 180, 1),
        slider(store, 'lightElevation', (v) => `Light elevation ${Math.round(v)}°`, -90, 90, 1),
        choices([
          {
            label: 'Key light',
            onClick: () => store.set({ lightAzimuth: -42, lightElevation: 48 }),
            isOn: (s) => s.lightAzimuth === -42 && s.lightElevation === 48,
          },
          {
            label: 'Headlight',
            onClick: () => store.set({ lightAzimuth: 0, lightElevation: 0 }),
            isOn: (s) => s.lightAzimuth === 0 && s.lightElevation === 0,
          },
        ]),
      ),
    ),

    section('Depth cues'),
    slider(store, 'depthFade', (v) => `Depth fade ${v.toFixed(2)} (far = darker)`, 0, 1, 0.01),
    ...when(
      (s) => s.style !== 'mip',
      slider(store, 'silhouette', (v) => `Silhouette ${v.toFixed(2)} (outlines)`, 0, 1, 0.01),
    ),

    section('Quality'),
    slider(store, 'sampleRate', (v) => `Sampling ${v.toFixed(1)} samples per voxel`, 0.5, 8, 0.1),
    ...when(
      projected,
      choices(
        [
          {
            label: 'Trilinear',
            onClick: () => store.set({ cubic: false }),
            isOn: (s) => !s.cubic,
          },
          {
            label: 'Tricubic',
            onClick: () => store.set({ cubic: true }),
            isOn: (s) => s.cubic,
          },
        ],
        'Interpolation',
      ),
    ),
    check(store, 'jitter', 'Jittered sampling (no banding)'),
    check(store, 'adaptiveQuality', 'Half the sampling while turning'),
    section('Value window'),
    check(store, 'windowOn', 'Value window: values From..To become 0..1, the rest 0'),
    slider(store, 'windowLo', (v) => `Window from ${v.toFixed(3)}`, lo, hi, (hi - lo) / 200),
    slider(store, 'windowHi', (v) => `Window to ${v.toFixed(3)}`, lo, hi, (hi - lo) / 200),
    section('Turn'),
    choices([
      { label: 'Reset turn', onClick: act.resetTurn },
      { label: 'Fit view', onClick: act.fitView },
    ]),
    choices(
      [
        {
          label: 'Y axis',
          onClick: () => store.set({ turnBothAxes: false }),
          isOn: (s) => !s.turnBothAxes,
        },
        {
          label: 'X and Y axis',
          onClick: () => store.set({ turnBothAxes: true }),
          isOn: (s) => s.turnBothAxes,
        },
      ],
      'Right-drag turn axis',
    ),
    slider(store, 'yaw', (v) => `Turn ${Math.round(v)}° (right-drag)`, -180, 180, 1),
    section('Initial offset'),
    offset('x', 'X'),
    offset('y', 'Y'),
    offset('z', 'Z'),
    // section('Motion'),
    // check(store, 'showTrail', 'Trail (fades and shrinks)'),
    // slider(store, 'trailLength', (v) => `Trail length ${v} steps`, 1, 10, 1),
    // slider(store, 'trailEndSize', (v) => `Oldest trail step size ${pct(v)}`, 0.1, 1, 0.01),
    // check(store, 'showDirection', 'Show direction (arrow to the next step)'),

    section('Crop'),
    check(store, 'showCropBox', 'Show crop box'),
    cropRange('x', 'X'),
    cropRange('y', 'Y'),
    cropRange('z', 'Z'),
    section('Cores'),
    check(
      store,
      'sliceGuides',
      'Slice guides: sagittal, coronal and axial cuts beside the activated core',
    ),
    section('Tables'),
    choices(
      [
        {
          label: 'Off',
          onClick: () => store.set({ valueLabels: 'off' }),
          isOn: (s) => s.valueLabels === 'off',
        },
        {
          label: 'Always',
          onClick: () => store.set({ valueLabels: 'always' }),
          isOn: (s) => s.valueLabels === 'always',
        },
      ],
      'Values on the tables',
    ),
    // Raw table section hidden
    // section('Raw table'),
    // slider(
    //   store,
    //   'rawTableDepth',
    //   (v) => `Raw table behind: ${pct(v)} of the volume depth`,
    //   0,
    //   1.5,
    //   0.01,
    // ),
    // slider(
    //   store,
    //   'rawTableHeight',
    //   (v) => `Raw table height: ${v.toFixed(2)} rows up (0 = same height)`,
    //   0,
    //   20,
    //   0.1,
    // ),
    // slider(
    //   store,
    //   'newTableTransparency',
    //   (v) => `New table transparency ${pct(v)} (0 = solid)`,
    //   0,
    //   1,
    //   0.01,
    // ),
    // ALIGNMENT (as Unity's, at the end of Settings)
    section('Alignment'),
    check(store, 'alignOn', 'Align runs (rigid, on bone; run 1 first frame = reference)'),
    choices([{ label: 'Compute', onClick: act.computeAlignment }]),
    alignReport,
  ];

  // ---- analysis tab (analysisTab.ts)
  const analysis = analysisTab(store, ens, act, questions);

  // ---- data tab
  const info = [
    `${ens.M} runs × ${ens.T} time steps`,
    `grid ${ens.X} × ${ens.Y} × ${ens.Z}`,
    `values ${ens.meta.data_min} … ${ens.meta.data_max}`,
    ens.meta.description ?? '',
    '',
    'Run parameter p:',
    ...ens.runNames.map((n, e) => `${n}  p = ${ens.params[e]}`),
  ].join('\n');
  // the data sets: one button per line
  const datasets = choices(
    DATASETS.map((d) => ({
      label: d.label,
      // the page starts again with that data set (as Unity's Data tab)
      onClick: () => {
        const u = new URL(window.location.href);
        u.searchParams.set('data', d.id);
        window.location.href = u.toString();
      },
      isOn: (s) => s.dataset === d.id,
    })),
  );
  datasets.el.classList.add('stacked');
  const dataTab: Control[] = [
    section('Data sets'),
    datasets,
    section('This data set'),
    custom(h('div', { class: 'note' }, info)),
  ];

  const tabs: Record<string, Control[]> = {
    settings: settingsTab,
    analysis,
    data: dataTab,
  };
  let shown = '';
  return {
    root,
    /** what the big volume shows: the transfer-function preview draws it */
    setScale: (d: ScaleData) => preview.setData(d),
    update(s: ViewState) {
      root.classList.toggle('closed', !s.settingsOpen);
      tabBtns.forEach((b, k) => b.classList.toggle('lit', tabNames[k][0] === s.settingsTab));
      if (shown !== s.settingsTab) {
        shown = s.settingsTab;
        content.replaceChildren(...tabs[shown].map((c) => c.el));
      }
      tabs[shown].forEach((c) => c.sync(s));
    },
  };
}
