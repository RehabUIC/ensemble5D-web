// chainCards.ts — the cards above the small volumes (the step chain), as in the Unity viewer:
//   normal view:      original → δ → [MEMBER FIRST: Over Runs → Over Time]   [TF − MF]
//                     (or TIME FIRST: Over Time → Over Runs); TF − MF shows the order gap in the big volume
//   analytical view:  original → δ → [TIME FIRST: Over Time → Over Runs] [MEMBER FIRST: Over Runs → Over Time]
//                     [TF − MF | TF | MF]: what the big volume shows
// The Over Runs / Over Time cards of the normal view can be dragged past each other to swap the order.
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { Store } from '../app/store';
import { litRuns, litSteps, questionMode, type GapView, type ViewState } from '../app/state';
import type { EnsembleScene } from '../render/ensembleScene';
import { RUN_MENU, RUN_MENU_ANALYTICAL, TIME_MENU, type RunOp, type TimeOp } from '../stats/ops';
import { isNoDelta } from '../stats/slide';
import { h, select, setSelect } from './dom';

export type SlotKind =
  'original' | 'delta' | 'runs' | 'time' | 'mfRuns' | 'mfTime' | 'tfTime' | 'tfRuns';

export interface ChainActions {
  autoKappa: () => void;
  autoDelta: () => void;
  resetDelta: () => void;
}

/** The slots shown for the current settings, in order. */
export function slotKinds(s: ViewState): SlotKind[] {
  if (s.analytical) return ['original', 'delta', 'tfTime', 'tfRuns', 'mfRuns', 'mfTime'];
  if (s.question >= 0)
    // a preset question: its formula's steps (with the gap: both routes, as in the Analytical view)
    return s.qShowGap
      ? ['original', 'delta', 'tfTime', 'tfRuns', 'mfRuns', 'mfTime']
      : s.qMemberFirst
        ? ['original', 'delta', 'mfRuns', 'mfTime']
        : ['original', 'delta', 'tfTime', 'tfRuns'];
  if (!s.showStats) return ['original', 'delta'];
  return [
    'original',
    'delta',
    ...((s.timeFirst ? ['time', 'runs'] : ['runs', 'time']) as SlotKind[]),
  ];
}

// the statistics' names on the cards (Unity's RunStatNames / TimeStatNames)
const RUN_NAME: Record<RunOp, string> = {
  none: 'none',
  mean: 'mean',
  max: 'max',
  min: 'min',
  median: 'median',
  std: 'std',
  frac: 'frac > h',
  slope: 'slope / p',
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

type Route = 'normal' | 'mf' | 'tf';
type OpKey = 'overRuns' | 'overTime' | 'mfRho' | 'mfSigma' | 'tfRho' | 'tfSigma';
const opKey = (kind: 'runs' | 'time', route: Route): OpKey =>
  route === 'normal'
    ? kind === 'runs'
      ? 'overRuns'
      : 'overTime'
    : route === 'mf'
      ? kind === 'runs'
        ? 'mfRho'
        : 'mfSigma'
      : kind === 'runs'
        ? 'tfRho'
        : 'tfSigma';

export function createChainCards(
  store: Store<ViewState>,
  scene: EnsembleScene,
  params: number[],
  T: number,
  runNames: string[],
  dataMax: number,
  act: ChainActions,
) {
  const objects: CSS2DObject[] = [];
  let layoutKey = '';
  let lastTimeFirst: boolean | null = null;
  let updaters: ((s: ViewState) => void)[] = [];
  /** where a dragged card was let go (screen centre), so the new card can fly from there */
  let dropFrom: { kind: 'runs' | 'time'; x: number; y: number } | null = null;

  const runsLabel = (s: ViewState) => {
    const lit = litRuns(s);
    return lit.length === 1
      ? runNames[lit[0]]
      : lit.length === runNames.length
        ? `all ${lit.length} runs`
        : `${lit.length} runs`;
  };
  const timeLabelOf = (s: ViewState) => {
    const st = litSteps(s, T);
    if (st.length === 0) return 'no time';
    return st.length === 1 ? `t${st[0]}` : `t${st[0]}…t${st[st.length - 1]}`;
  };

  // ---- the card right of the row: TF − MF (normal view) or TF − MF / TF / MF (analytical view)
  const gapBtn = h(
    'button',
    { class: 'btn gapbtn', title: 'Show the order gap TF − MF in the big volume' },
    'TF − MF',
  );
  gapBtn.addEventListener('click', () => store.set((s) => ({ showGap: !s.showGap })));
  const gapViewBtns = (['gap', 'tf', 'mf'] as GapView[]).map((v) => {
    const b = h('button', { class: 'btn gapbtn' }, v === 'gap' ? 'TF − MF' : v.toUpperCase());
    b.addEventListener('click', () => store.set({ gapView: v }));
    return b;
  });
  const gapCard = h('div', { class: 'card gapcard' }, gapBtn, ...gapViewBtns);
  const gapObj = new CSS2DObject(gapCard);
  gapObj.center.set(0, 0.5);
  scene.scene.add(gapObj);

  // ---- dragging the Over Runs / Over Time cards (RunTimeGridCardDrag.cs): the card on the left comes first
  const normalCards: Partial<Record<'runs' | 'time', HTMLElement>> = {};
  function makeDraggable(card: HTMLElement, kind: 'runs' | 'time'): void {
    card.classList.add('draggable');
    card.title = 'Drag past the other card to change the order';
    let start: { x: number; y: number } | null = null;
    let moved = false;
    card.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest('select, button, input')) return;
      e.stopPropagation();
      start = { x: e.clientX, y: e.clientY };
      moved = false;
      card.setPointerCapture(e.pointerId);
      card.style.transition = 'none';
    });
    card.addEventListener('pointermove', (e) => {
      if (!start) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      card.classList.add('dragging');
      // `translate` adds to the transform three.js sets, so the card can move without a fight
      card.style.translate = `${dx}px ${dy}px`;
    });
    const end = () => {
      if (!start) return;
      start = null;
      card.classList.remove('dragging');
      const other = normalCards[kind === 'runs' ? 'time' : 'runs'];
      if (moved && other) {
        const mine = card.getBoundingClientRect();
        const theirs = other.getBoundingClientRect();
        const iAmLeft = mine.left + mine.width / 2 < theirs.left + theirs.width / 2;
        const timeFirst = kind === 'time' ? iAmLeft : !iAmLeft;
        if (timeFirst !== store.get().timeFirst) {
          dropFrom = { kind, x: mine.left + mine.width / 2, y: mine.top + mine.height / 2 };
          store.set({ timeFirst });
          return;
        }
      }
      // not swapped: fly back to its place
      card.style.transition = 'translate 0.25s ease';
      card.style.translate = '';
    };
    card.addEventListener('pointerup', end);
    card.addEventListener('pointercancel', end);
  }

  function opCard(kind: 'runs' | 'time', route: Route): HTMLElement {
    const isRuns = kind === 'runs';
    const menu = (
      isRuns
        ? route === 'normal'
          ? RUN_MENU
          : RUN_MENU_ANALYTICAL
        : route === 'normal'
          ? TIME_MENU
          : TIME_MENU.filter((m) => m.op !== 'none')
    ).map((m) => ({ value: m.op, label: m.label }));
    const key = opKey(kind, route);
    const dd = select(menu, String(store.get()[key]), (v) =>
      store.set({ [key]: v } as Partial<ViewState>),
    );
    // "one run": a second row with the data set's runs (this card's own run)
    const runKey = route === 'tf' ? 'oneRunTF' : 'oneRun';
    const runDd = select(
      runNames.map((n, e) => ({ value: String(e), label: n })),
      String(store.get()[runKey]),
      (v) => store.set({ [runKey]: Number(v) } as Partial<ViewState>),
    );
    const runRow = h('div', { class: 'oprow' }, h('span', { class: 'kind' }, 'RUN'), runDd);
    // frac > h: the h slider on the card, shown while frac is chosen (h is shared)
    const hLabel = h('span', { class: 'kind' });
    const hInput = h('input', { type: 'range', min: 0, max: dataMax, step: dataMax / 100 });
    hInput.addEventListener('input', () => store.set({ fracH: Number(hInput.value) }));
    hInput.addEventListener('pointerdown', (e) => e.stopPropagation());
    const hRow = h('div', { class: 'oprow frac' }, hLabel, hInput);
    const info = h('div', { class: 'info' });
    const card = h(
      'div',
      { class: 'card op' },
      h(
        'div',
        { class: 'oprow' },
        h('span', { class: 'kind' }, isRuns ? 'OVER RUNS' : 'OVER TIME'),
        dd,
      ),
      runRow,
      hRow,
      info,
    );
    if (route === 'normal') {
      normalCards[kind] = card;
      makeDraggable(card, kind);
    }
    updaters.push((s) => {
      const op = s[key] as RunOp | TimeOp;
      setSelect(dd, String(op));
      runRow.style.display = isRuns && op === 'one' ? '' : 'none';
      setSelect(runDd, String(s[runKey]));
      hRow.style.display = op === 'frac' ? '' : 'none';
      hLabel.textContent = `h = ${s.fracH.toFixed(2)}`;
      if (document.activeElement !== hInput) hInput.value = String(s.fracH);
      info.textContent = route === 'normal' ? normalInfo(s, kind) : analyticalInfo(s, kind, route);
    });
    return card;
  }

  // the info line of the normal view's cards (RunTimeGridUI.UpdateStatCards)
  function normalInfo(s: ViewState, kind: 'runs' | 'time'): string {
    const nE = litRuns(s).length;
    const steps = litSteps(s, T);
    const nC = steps.length;
    const runs = nE === 1 ? '1 run' : `${nE} runs`;
    const stepsTxt = nC === 1 ? '1 step' : `${nC} steps`;
    if (nE === 0) return 'no runs selected';
    const rs = s.overRuns;
    const runsLine = (of: string) =>
      rs === 'none'
        ? `${runs} overlaid`
        : nE === 1 && (rs === 'std' || rs === 'slope')
          ? '1 run: no spread'
          : `${RUN_NAME[rs]} of ${runs}${of}`;
    const ts = s.overTime;
    if (s.timeFirst) {
      if (kind === 'runs') return runsLine('');
      return ts === 'none'
        ? `${stepsTxt} overlaid, per run`
        : ts === 'scrub'
          ? `each run at t${s.time}`
          : ts === 'argmax'
            ? 'peak time of each run'
            : `${TIME_NAME[ts]} of each run, ${stepsTxt}`;
    }
    if (kind === 'runs') return runsLine(nC === 1 ? ` at t${s.time}` : ', each step');
    const t0 = steps[0] ?? 0;
    const t1 = steps[nC - 1] ?? 0;
    return ts === 'none'
      ? `${stepsTxt} overlaid`
      : ts === 'scrub'
        ? `at t${s.time}`
        : nC === 1
          ? '1 step: pick All or Range'
          : ts === 'argmax'
            ? `peak time, t${t0}…t${t1}`
            : `${TIME_NAME[ts]} over t${t0}…t${t1}`;
  }

  // the analytical view's cards: the first step names what goes in, the second what it is taken of
  function analyticalInfo(s: ViewState, kind: 'runs' | 'time', route: Route): string {
    const first = route === 'tf' ? kind === 'time' : kind === 'runs';
    if (first) return `${runsLabel(s)} · ${timeLabelOf(s)}`;
    return route === 'tf' ? "of each run's value" : "of each step's value";
  }

  // a preset question's step: its title and what goes in (RunTimeGridViewer.FillStep), no dropdown
  function presetCard(kind: 'mfRuns' | 'mfTime' | 'tfTime' | 'tfRuns'): HTMLElement {
    const title = h('div', { class: 'title' });
    const info = h('div', { class: 'info' });
    updaters.push((s) => {
      const rhoName =
        s.qRho === 'one'
          ? `run ${runNames[s.oneRun] ?? ''}`
          : s.qRho === 'frac'
            ? 'frac > h'
            : s.qRho === 'slope'
              ? 'slope over p'
              : s.qRho;
      const sigmaName =
        s.qSigma === 'argmax' ? 'peak time' : s.qSigma === 'scrub' ? `at t${s.time}` : s.qSigma;
      const who = `${runsLabel(s)} · ${timeLabelOf(s)}`;
      if (kind === 'tfTime') {
        title.textContent = `${sigmaName} over time`;
        info.textContent = who;
      } else if (kind === 'mfRuns') {
        title.textContent = `${rhoName} over runs`;
        info.textContent = who;
      } else if (kind === 'tfRuns') {
        title.textContent = s.question === 7 ? 'slope over p' : `${rhoName} over runs`;
        info.textContent = s.question === 7 ? '(runs with a peak)' : "of each run's value";
      } else {
        title.textContent = `${sigmaName} over time`;
        info.textContent = "of each step's value";
      }
    });
    return h('div', { class: 'card op preset' }, title, info);
  }

  function cardFor(kind: SlotKind, preset: boolean): HTMLElement {
    if (preset && kind !== 'original' && kind !== 'delta' && kind !== 'runs' && kind !== 'time')
      return presetCard(kind);
    switch (kind) {
      case 'original': {
        const info = h('div', { class: 'info' });
        updaters.push((s) => (info.textContent = `${runsLabel(s)} · ${timeLabelOf(s)}`));
        return h('div', { class: 'card big' }, h('div', { class: 'title' }, 'original'), info);
      }
      case 'delta': {
        const title = h('div', { class: 'title' });
        updaters.push((s) => {
          title.textContent = isNoDelta(s.delta, params)
            ? 'δ = 0'
            : s.deltaSource === 'manual'
              ? 'δ = manual'
              : s.deltaSource === 'auto'
                ? 'δ = auto'
                : 'δ = κ';
        });
        return h(
          'div',
          { class: 'card big' },
          title,
          h(
            'div',
            { class: 'btnrow' },
            h('button', { class: 'btn small', onclick: act.autoKappa }, 'Auto κ'),
            h('button', { class: 'btn small', onclick: act.autoDelta }, 'Auto δ'),
            h('button', { class: 'btn small', onclick: act.resetDelta }, 'Reset δ'),
          ),
        );
      }
      case 'runs':
        return opCard('runs', 'normal');
      case 'time':
        return opCard('time', 'normal');
      case 'mfRuns':
        return opCard('runs', 'mf');
      case 'mfTime':
        return opCard('time', 'mf');
      case 'tfTime':
        return opCard('time', 'tf');
      case 'tfRuns':
        return opCard('runs', 'tf');
    }
  }

  function frameLabel(
    text: string,
    onClick: () => void,
    chosen: (s: ViewState) => boolean,
    title: string,
    dimmed: (s: ViewState) => boolean = () => false,
  ): HTMLElement {
    const el = h('div', { class: 'frame-label', title }, text);
    el.addEventListener('click', onClick);
    updaters.push((s) => {
      el.classList.toggle('chosen', chosen(s));
      el.classList.toggle('dimmed', dimmed(s));
    });
    return el;
  }

  // a dropped card flies from where it was let go to its new place
  function flyDropped(): void {
    if (!dropFrom) return;
    const card = normalCards[dropFrom.kind];
    const from = dropFrom;
    dropFrom = null;
    if (!card) return;
    requestAnimationFrame(() => {
      const r = card.getBoundingClientRect();
      card.style.transition = 'none';
      card.style.translate = `${from.x - (r.left + r.width / 2)}px ${from.y - (r.top + r.height / 2)}px`;
      requestAnimationFrame(() => {
        card.style.transition = 'translate 0.3s ease';
        card.style.translate = '';
      });
    });
  }

  return {
    /** call when the settings change: rebuilds the cards if the row changed, else only updates them */
    update(s: ViewState) {
      const kinds = slotKinds(s);
      const preset = !s.analytical && s.question >= 0;
      const key =
        kinds.join(',') + '|' + s.statSize + '|' + (preset ? `q${s.question}` : s.analytical);
      const swapped =
        !questionMode(s) && s.showStats && lastTimeFirst !== null && lastTimeFirst !== s.timeFirst;
      lastTimeFirst = s.timeFirst;
      if (key !== layoutKey) {
        layoutKey = key;
        objects.forEach((o) => {
          o.element.remove();
          o.removeFromParent();
        });
        objects.length = 0;
        updaters = [];
        delete normalCards.runs;
        delete normalCards.time;
        // a compact row under the top bar: small volumes, their cards (wider than they are) side by side
        const size = Math.max(0.12, 0.12 + 0.15 * (s.statSize - 0.2));
        const both = kinds.length > 5; // both routes side by side
        const gapAfter = both ? [1, 3] : [1];
        const pad = both ? 0.165 : 0.17; // half a card and a margin
        const slots = scene.layoutRow(kinds.length, size, gapAfter, both ? 0.325 : 0.34, 0.2);
        kinds.forEach((kind, k) => {
          const el = cardFor(kind, preset);
          el.classList.toggle('compact', kinds.length > 5); // six cards in a row: narrower
          const obj = new CSS2DObject(el);
          obj.center.set(0.5, 1);
          slots[k].top.add(obj);
          objects.push(obj);
        });
        const frames = both
          ? [
              {
                from: 2,
                to: 3,
                colour: '#ff9f43',
                el: frameLabel(
                  'TIME FIRST',
                  () => store.set({ gapView: 'tf' }),
                  (x) => x.gapView === 'tf',
                  'Show the time-first result in the big volume',
                  (x) => x.gapView === 'mf',
                ),
                onClick: () => store.set({ gapView: 'tf' }),
              },
              {
                from: 4,
                to: 5,
                colour: '#4fb3ff',
                el: frameLabel(
                  'MEMBER FIRST',
                  () => store.set({ gapView: 'mf' }),
                  (x) => x.gapView === 'mf',
                  'Show the member-first result in the big volume',
                  (x) => x.gapView === 'tf',
                ),
                onClick: () => store.set({ gapView: 'mf' }),
              },
            ]
          : preset
            ? [
                {
                  from: 2,
                  to: 3,
                  colour: '#f0a830',
                  el: frameLabel(
                    s.qMemberFirst ? 'MEMBER FIRST' : 'TIME FIRST',
                    () => {},
                    () => false,
                    'The order of this question’s two steps',
                  ),
                },
              ]
            : s.showStats
              ? [
                  {
                    from: 2,
                    to: 3,
                    colour: '#f0a830',
                    el: frameLabel(
                      s.timeFirst ? 'TIME FIRST' : 'MEMBER FIRST',
                      showRoute,
                      (x) => !x.showGap,
                      'Show this result in the big volume (drag a card past the other to swap the order)',
                    ),
                    onClick: showRoute,
                  },
                ]
              : [];
        scene.setFrames(frames, pad);
        // the TF − MF card stands right of the last slot, clear of the frame, at the row's mid height
        const last = slots[slots.length - 1].view.root.position;
        gapObj.position.set(last.x + pad + 0.02, scene.rowMid, 0);
        // the swap: the two operation volumes (with their cards) glide to their new places (Unity's AnimateSwap)
        if (swapped) {
          const xa = slots[2].view.root.position.x;
          const xb = slots[3].view.root.position.x;
          scene.glide(2, xb, xa);
          scene.glide(3, xa, xb);
          flyDropped();
        }
      }
      // the data view: the TF − MF button; a question with both routes: TF − MF / TF / MF; other questions: none
      const asking = questionMode(s);
      const threeWay = s.analytical || (s.question >= 0 && s.qShowGap);
      const gapShown = asking ? threeWay : s.showStats;
      gapObj.visible = gapShown;
      gapCard.style.display = gapShown ? '' : 'none';
      gapBtn.style.display = asking ? 'none' : '';
      gapBtn.classList.toggle('lit', s.showGap);
      gapViewBtns.forEach((b, k) => {
        b.style.display = threeWay ? '' : 'none';
        b.classList.toggle('lit', s.gapView === (['gap', 'tf', 'mf'] as GapView[])[k]);
      });
      updaters.forEach((u) => u(s));
      // the analytical view: the chosen route's frame is lit yellow, the other dimmed (TF − MF: both in their colours)
      if (s.analytical) {
        const lit = '#ffd14d';
        const dim = '#4a5063';
        scene.setFrameColours([
          s.gapView === 'tf' ? lit : s.gapView === 'mf' ? dim : '#ff9f43',
          s.gapView === 'mf' ? lit : s.gapView === 'tf' ? dim : '#4fb3ff',
        ]);
      }
    },
  };

  // clicking the route frame: the big volume shows that route's result (TF − MF off)
  function showRoute(): void {
    store.set({ showGap: false });
  }
}
