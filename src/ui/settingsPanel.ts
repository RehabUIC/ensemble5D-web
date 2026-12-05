// settingsPanel.ts — the panel on the right with three tabs: Settings (the look), Analysis (statistics,
// analytical view, δ) and Data. Every row is bound to one setting.
import type { Store } from '../app/store';
import type { ColorBy, ViewState, VolumeStyle } from '../app/state';
import type { Ensemble } from '../data/ensemble';
import { DATASETS } from '../data/loadEnsemble';
import { deltaOf } from '../stats/slide';
import { check, choices, custom, note, section, slider, sliderOf, type Control } from './controls';
import { h } from './dom';

export interface PanelActions {
  resetTurn: () => void;
  fitView: () => void;
  autoKappa: () => void;
  autoDelta: () => void;
  resetDelta: () => void;
}

export function createSettingsPanel(store: Store<ViewState>, ens: Ensemble, act: PanelActions) {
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
  const colour = (v: ColorBy, label: string) => ({
    label,
    onClick: () => store.set({ colorBy: v }),
    isOn: (s: ViewState) => s.colorBy === v,
  });
  const lo = ens.meta.data_min;
  const hi = ens.meta.data_max;
  const cropSlider = (k: 'x0' | 'x1' | 'y0' | 'y1' | 'z0' | 'z1', text: string) =>
    sliderOf(
      store,
      (s) => s.crop[k],
      (v) => store.set((s) => ({ crop: { ...s.crop, [k]: v } })),
      (v) => `${text} ${pct(v)}`,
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

  const settingsTab: Control[] = [
    section('Statistic volumes'),
    check(store, 'showStats', 'Over Runs / Over Time volumes'),
    slider(store, 'statSize', (v) => `Their size ${pct(v)} of the main volume`, 0.2, 1, 0.01),
    section('Look'),
    choices(
      [
        style('glow', 'Glow'),
        style('enhanced', 'Enhanced'),
        style('solid', 'Solid'),
        style('surface', 'Surface'),
      ],
      'Style',
    ),
    slider(store, 'solidLevel', (v) => `Solid / surface level ${pct(v)} of the max`, 0.05, 1, 0.01),
    choices([colour('value', 'Value'), colour('run', 'Run'), colour('time', 'Time')], 'Colour by'),
    slider(store, 'shading', (v) => `Shading ${v.toFixed(2)} (Enhanced)`, 0, 1, 0.01),
    slider(store, 'opacity', (v) => `Opacity ${v.toFixed(2)}`, 0.01, 3, 0.01),
    check(store, 'transparencyByValue', 'Transparency follows the value'),
    slider(store, 'brightAt', (v) => `Brightest at ${pct(v)} of the max`, 0.05, 1, 0.01),
    slider(store, 'depthFade', (v) => `Depth fade ${v.toFixed(2)}`, 0, 1, 0.01),
    slider(store, 'raySteps', (v) => `Ray steps ${v} (lower = faster)`, 16, 1024, 1),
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
    section('Motion'),
    check(store, 'showTrail', 'Trail (fades and shrinks)'),
    slider(store, 'trailLength', (v) => `Trail length ${v} steps`, 1, 10, 1),
    slider(store, 'trailEndSize', (v) => `Oldest trail step size ${pct(v)}`, 0.1, 1, 0.01),
    check(store, 'showDirection', 'Show direction (arrow to the next step)'),
    section('Crop'),
    check(store, 'showCropBox', 'Show crop box'),
    cropSlider('x0', 'X from'),
    cropSlider('x1', 'X to'),
    cropSlider('y0', 'Y from'),
    cropSlider('y1', 'Y to'),
    cropSlider('z0', 'Z from'),
    cropSlider('z1', 'Z to'),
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
    section('Raw table'),
    slider(
      store,
      'rawTableDepth',
      (v) => `Raw table behind: ${pct(v)} of the volume depth`,
      0,
      1.5,
      0.01,
    ),
    slider(
      store,
      'rawTableHeight',
      (v) => `Raw table height: ${v.toFixed(2)} rows up (0 = same height)`,
      0,
      20,
      0.1,
    ),
    slider(
      store,
      'newTableTransparency',
      (v) => `New table transparency ${pct(v)} (0 = solid)`,
      0,
      1,
      0.01,
    ),
  ];

  // ---- analysis tab
  const deltaList = h('div', { class: 'note' });

  const analysisTab: Control[] = [
    // Show the data: back to the runs; Analytical view: both routes side by side (as Unity's Analysis tab)
    choices([
      {
        label: 'Show the data',
        onClick: () => store.set({ analytical: false }),
        isOn: (s) => !s.analytical,
      },
      {
        label: 'Analytical view',
        onClick: () => store.set({ analytical: true, showStats: true }),
        isOn: (s) => s.analytical,
      },
    ]),
    section('δ time alignment'),
    sliderOf(
      store,
      (s) => s.delta.kappa,
      (v) => store.set((s) => ({ delta: { ...s.delta, kappa: v }, deltaNote: '' })),
      (v) => `κ = ${v.toFixed(2)} steps per unit p`,
      -20,
      20,
      0.05,
    ),
    choices([
      { label: 'Auto κ', onClick: act.autoKappa },
      { label: 'Auto δ', onClick: act.autoDelta },
      { label: 'Reset δ', onClick: act.resetDelta },
    ]),
    note((s) => s.deltaNote || 'Auto κ / Auto δ fit at the active core (pick a voxel first).'),
    custom(deltaList, (s) => {
      deltaList.textContent = ens.runNames
        .map((n, e) => `${n}  δ = ${deltaOf(s.delta, ens.params, e).toFixed(2)}`)
        .join('\n');
    }),
  ];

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
  const dataTab: Control[] = [
    section('Data sets'),
    choices(
      DATASETS.map((d) => ({ label: d.label, onClick: () => {}, isOn: (s) => s.dataset === d.id })),
    ),
    section('This data set'),
    custom(h('div', { class: 'note' }, info)),
  ];

  const tabs: Record<string, Control[]> = {
    settings: settingsTab,
    analysis: analysisTab,
    data: dataTab,
  };
  let shown = '';
  return {
    root,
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
