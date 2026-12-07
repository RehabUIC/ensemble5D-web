// analysisTab.ts — the Analysis tab of the settings panel (the Unity viewer's RunTimeGridQuestionsUI):
//   DATA VIEW          Show the data · Analytical view · Bento box
//   EXAMPLE QUESTIONS  the seven presets and the per-voxel timing question; a click shows its answer on the big volume
//   while a question is shown:
//   ANSWER             how to read the volume
//   COMPOSITION        the formula, notes, the colour scale ends and θ, hide noise, the frac threshold
//   PICKED VOXEL       its member-first / time-first values; outliers and κ(x) (per-voxel); no-signal / flagged (Q4)
//   SLIDES             κ, p0, blend, fit radius; κ̂ fit · δ̂ free · Reset
//   RESIDUAL ENERGY    E_e of every run, flagged runs in red
import type { Store } from '../app/store';
import { litRuns, questionMode, type ViewState } from '../app/state';
import type { Ensemble } from '../data/ensemble';
import {
  PER_VOXEL_QUESTION,
  PER_VOXEL_READ,
  PRESET_Q,
  PRESET_READ,
  type Questions,
} from '../stats/questions';
import { check, custom, section, sliderOf, type Control } from './controls';
import { readingOf, readingText } from './readingCard';
import { h } from './dom';

export interface AnalysisActions {
  showData: () => void;
  askAnalytical: () => void;
  askQuestion: (i: number) => void;
  showBento: () => void;
  autoKappa: () => void;
  autoDelta: () => void;
  resetDelta: () => void;
}

export function analysisTab(
  store: Store<ViewState>,
  ens: Ensemble,
  act: AnalysisActions,
  q: Questions,
): Control[] {
  const wide = (label: string, onclick: () => void, tall = false) =>
    h('button', { class: 'btn wide' + (tall ? ' tall' : ''), onclick }, label);
  const showData = wide('Show the data', act.showData);
  const analytical = wide('Analytical view', act.askAnalytical);
  const bento = wide('Bento box', act.showBento);
  const status = h('div', { class: 'note' });
  const qBtns = [...PRESET_Q, PER_VOXEL_QUESTION].map((text, i) =>
    wide(`${i + 1}. ${text}`, () => act.askQuestion(i), true),
  );

  // the answer group: shown only while a question is asked
  const answer = h('div', { class: 'note big' });
  const formula = h('div', { class: 'note formula' });
  const notes = h('div', { class: 'note' });
  const scale = h('div', { class: 'note' });
  const picked = h('div', { class: 'note' });
  const perVoxel = h('div', { class: 'note' });
  const noSignal = h('div', { class: 'note' });
  const slideNote = h('div', { class: 'note' });
  const residual = h('div', { class: 'note' });
  const hideNoise = check(store, 'useTheta', 'Hide noise (dead band |V| < θ)');
  const frac = sliderOf(
    store,
    (s) => s.fracH,
    (v) => store.set({ fracH: v }),
    (v) => `frac threshold ${+v.toFixed(3)}`,
    Math.min(0, ens.meta.data_min),
    ens.meta.data_max,
    ens.meta.data_max / 200,
  );
  const kappa = sliderOf(
    store,
    (s) => s.delta.kappa,
    (v) => store.set((s) => ({ delta: { ...s.delta, kappa: v }, deltaSource: 'manual' })),
    (v) => `κ ${v.toFixed(2)} steps per unit p`,
    -20,
    20,
    0.05,
  );
  const p0 = sliderOf(
    store,
    (s) => s.delta.p0,
    (v) => store.set((s) => ({ delta: { ...s.delta, p0: v }, deltaSource: 'manual' })),
    (v) => `p0 ${v.toFixed(2)}`,
    q.pMin,
    Math.max(q.pMax, q.pMin + 1e-3),
    (q.pMax - q.pMin) / 200 || 0.001,
  );
  const blend = sliderOf(
    store,
    (s) => s.delta.blend,
    (v) => store.set((s) => ({ delta: { ...s.delta, blend: v }, deltaSource: 'manual' })),
    (v) => `blend ${v.toFixed(2)}   (0 = raw, 1 = fully aligned)`,
    0,
    1,
    0.01,
  );
  const radius = sliderOf(
    store,
    (s) => s.fitRadius,
    (v) => store.set({ fitRadius: Math.round(v) }),
    (v) => (v === 0 ? 'fit radius 0 (picked voxel only)' : `fit radius ${v} voxels`),
    0,
    8,
    1,
  );
  const fitBtns = h(
    'div',
    { class: 'btnrow' },
    h('button', { class: 'btn', onclick: act.autoKappa }, 'κ̂ fit'),
    h('button', { class: 'btn', onclick: act.autoDelta }, 'δ̂ free'),
    h('button', { class: 'btn', onclick: act.resetDelta }, 'Reset'),
  );
  const group = h(
    'div',
    { class: 'answer' },
    h('div', { class: 'section' }, 'Answer'),
    answer,
    h('div', { class: 'section' }, 'Composition'),
    formula,
    notes,
    scale,
    hideNoise.el,
    frac.el,
    h('div', { class: 'section' }, 'Picked voxel'),
    picked,
    perVoxel,
    noSignal,
    h('div', { class: 'section' }, 'Slides'),
    h(
      'div',
      { class: 'note' },
      'δ_e = blend · ( κ (p_e − p0) + extra_e )   applied to every run before the statistics',
    ),
    kappa.el,
    p0.el,
    blend.el,
    radius.el,
    fitBtns,
    slideNote,
    h('div', { class: 'section' }, 'Residual energy  E_e'),
    residual,
  );

  let lastKey = '';
  const sync = (s: ViewState) => {
    const asking = questionMode(s);
    qBtns.forEach((b, i) => b.classList.toggle('lit', i === s.question));
    analytical.classList.toggle('lit', s.analytical && s.question < 0);
    showData.classList.toggle('lit', !asking && !s.bento);
    bento.classList.toggle('lit', s.bento);
    group.style.display = asking ? '' : 'none';
    status.textContent =
      `Included runs: ${litRuns(s).length} of ${ens.M} (run cards, left)   ·   time t${s.time} (time cards, bottom)` +
      (asking ? '' : '\nClick a question: its answer replaces the data on the main volume.');
    const fracOn = s.analytical
      ? s.mfRho === 'frac' || s.tfRho === 'frac'
      : s.question >= 0 && s.qRho === 'frac';
    frac.el.style.display = fracOn ? '' : 'none';
    [hideNoise, frac, kappa, p0, blend, radius].forEach((c) => c.sync(s));
    if (!asking || !q.in) return;
    // no preset question (the Analytical view with its own menus): the answer is the reading of what is shown
    if (s.question < 0) {
      const r = readingOf(s, ens.runNames, ens.T);
      answer.textContent = r ? readingText(r) : '';
    }
    // the texts follow the engine's last evaluation
    const key = JSON.stringify([
      s.question,
      s.analytical,
      q.V.length,
      q.pickMF,
      q.pickTF,
      q.theta,
      q.note,
      s.time,
      s.delta,
      q.resE,
    ]);
    if (key === lastKey) return;
    lastKey = key;
    if (s.question >= 0)
      answer.textContent = q.perVoxelMode
        ? PER_VOXEL_READ
        : s.question < PRESET_READ.length
          ? `→ ${PRESET_READ[s.question]}`
          : '';
    formula.textContent = q.formula();
    const n = q.compositionNotes();
    notes.textContent = n;
    notes.style.display = n ? '' : 'none';
    scale.textContent = q.scaleText();
    picked.textContent = `${q.pickedText()}\nclick or drag in the volume to pick a voxel`;
    perVoxel.style.display = q.perVoxelMode ? '' : 'none';
    if (q.perVoxelMode) perVoxel.textContent = q.perVoxelReadout().join('\n');
    noSignal.style.display = s.question === 3 ? '' : 'none';
    if (s.question === 3) {
      const l = q.noSignalLine();
      noSignal.replaceChildren(
        h('b', {}, 'No signal here: '),
        l.noSignal,
        h('br', {}),
        h('b', {}, 'Flagged: '),
        l.flagged,
      );
    }
    const note = s.deltaNote || q.note;
    slideNote.textContent = note;
    slideNote.style.display = note ? '' : 'none';
    residual.replaceChildren(
      ...q.residualLines().map((l) => h('div', { class: l.flagged ? 'flagged' : '' }, l.text)),
    );
  };

  return [
    section('Data view'),
    custom(h('div', { class: 'stack' }, showData, analytical, bento)),
    section('Example questions'),
    custom(status),
    // only the first two example questions are shown; the rest are hidden
    custom(h('div', { class: 'stack' }, ...qBtns.slice(0, 2))),
    custom(group, sync),
  ];
}
