// chainCards.ts — the cards beside the small volumes (the step chain, a column down the left side):
//   normal view:      original → [MEMBER FIRST: Over Runs → Over Time]   [TF − MF]
//                     (or TIME FIRST: Over Time → Over Runs); TF − MF shows the order gap in the big volume
//   analytical view:  original → [upper box: Over Time → Over Runs] [lower box: Over Runs → Over Time]
//                     [|A − B| | A | B]: what the big volume shows (A, B = each box's order, TF or MF)
// The Over Runs / Over Time cards can be dragged past each other to swap the order (the upper one comes first): in
// the normal view, and in each box of the analytical view on its own (so both boxes can be time first, or both
// member first).
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { Store } from '../app/store';
import {
  boxOrders,
  litRuns,
  litSteps,
  orderName,
  questionMode,
  type GapView,
  type ViewState,
} from '../app/state';
import type { EnsembleScene } from '../render/ensembleScene';
import { RUN_MENU, RUN_MENU_ANALYTICAL, TIME_MENU, type RunOp, type TimeOp } from '../stats/ops';
import { h, select, setSelect } from './dom';
import { themeFor } from './theme';

export type SlotKind = 'original' | 'runs' | 'time' | 'mfRuns' | 'mfTime' | 'tfTime' | 'tfRuns';

/** The slots shown for the current settings, in order. */
export function slotKinds(s: ViewState): SlotKind[] {
  if (s.analytical)
    // the left box (tf…) and the right box (mf…), each in its own order
    return [
      'original',
      ...((s.leftTimeFirst ? ['tfTime', 'tfRuns'] : ['tfRuns', 'tfTime']) as SlotKind[]),
      ...((s.rightTimeFirst ? ['mfTime', 'mfRuns'] : ['mfRuns', 'mfTime']) as SlotKind[]),
    ];
  if (s.question >= 0)
    // a preset question: its formula's steps (with the gap: both routes, as in the Analytical view)
    return s.qShowGap
      ? ['original', 'tfTime', 'tfRuns', 'mfRuns', 'mfTime']
      : s.qMemberFirst
        ? ['original', 'mfRuns', 'mfTime']
        : ['original', 'tfTime', 'tfRuns'];
  if (!s.showStats) return ['original'];
  return ['original', ...((s.timeFirst ? ['time', 'runs'] : ['runs', 'time']) as SlotKind[])];
}

// the statistics' names on the cards (Unity's RunStatNames / TimeStatNames)
const RUN_NAME: Record<RunOp, string> = {
  none: 'none',
  mean: 'mean',
  max: 'max',
  min: 'min',
  median: 'median',
  std: 'std',
  iqr: 'IQR',
  mad: 'MAD',
  p10: 'P10',
  p90: 'P90',
  modes: 'modes',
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
  range: 'range',
  rise: 'max rise',
  argmax: 'argmax',
  onset: 'onset > h',
  scrub: 'scrub',
  frac: 'frac > h',
};

/** whose operations a card shows: the normal view's, or the analytical view's right (mf) / left (tf) box */
type Route = 'normal' | 'mf' | 'tf';
/** the setting that holds each group's order */
const orderKey = (g: Route): 'timeFirst' | 'leftTimeFirst' | 'rightTimeFirst' =>
  g === 'normal' ? 'timeFirst' : g === 'tf' ? 'leftTimeFirst' : 'rightTimeFirst';
/** the slots of each group's two cards */
const groupSlots = (g: Route): [number, number] => (g === 'mf' ? [3, 4] : [1, 2]);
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
  T: number,
  runNames: string[],
  dataMax: number,
) {
  const objects: CSS2DObject[] = [];
  let layoutKey = '';
  let lastOrders: Record<Route, boolean> | null = null;
  let updaters: ((s: ViewState) => void)[] = [];
  /** where a dragged card was let go (screen centre), so the new card can fly from there */
  let dropFrom: { group: Route; kind: 'runs' | 'time'; x: number; y: number } | null = null;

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

  // ---- the card under the column: TF − MF (normal view) or TF − MF / TF / MF (analytical view)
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
  gapObj.center.set(0.5, 0);
  scene.chain.add(gapObj);

  // ---- dragging the Over Runs / Over Time cards (RunTimeGridCardDrag.cs): the upper card comes first.
  // Each group (the normal view's pair, or one box of the analytical view) swaps on its own.
  const dragCards: Record<Route, Partial<Record<'runs' | 'time', HTMLElement>>> = {
    normal: {},
    tf: {},
    mf: {},
  };
  function makeDraggable(card: HTMLElement, kind: 'runs' | 'time', group: Route): void {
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
      const other = dragCards[group][kind === 'runs' ? 'time' : 'runs'];
      if (moved && other) {
        const mine = card.getBoundingClientRect();
        const theirs = other.getBoundingClientRect();
        const iAmFirst = mine.top + mine.height / 2 < theirs.top + theirs.height / 2;
        const timeFirst = kind === 'time' ? iAmFirst : !iAmFirst;
        const key = orderKey(group);
        if (timeFirst !== store.get()[key]) {
          dropFrom = { group, kind, x: mine.left + mine.width / 2, y: mine.top + mine.height / 2 };
          store.set({ [key]: timeFirst } as Partial<ViewState>);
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
        // the grip: press here (or anywhere on the card but its menus) and drag up / down to swap the order
        h('span', { class: 'grip', title: 'Drag up or down to change the order' }, '⠿'),
        h('span', { class: 'kind' }, isRuns ? 'OVER RUNS' : 'OVER TIME'),
        dd,
      ),
      runRow,
      hRow,
      info,
    );
    dragCards[route][kind] = card;
    makeDraggable(card, kind, route);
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
            : ts === 'onset'
              ? 'onset time of each run'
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
            : ts === 'onset'
              ? `onset time, t${t0}…t${t1}`
              : `${TIME_NAME[ts]} over t${t0}…t${t1}`;
  }

  // the analytical view's cards: the first step names what goes in, the second what it is taken of
  function analyticalInfo(s: ViewState, kind: 'runs' | 'time', route: Route): string {
    const { leftTF, rightTF } = boxOrders(s);
    const boxTF = route === 'tf' ? leftTF : rightTF;
    const first = boxTF ? kind === 'time' : kind === 'runs';
    if (first) return `${runsLabel(s)} · ${timeLabelOf(s)}`;
    return boxTF ? "of each run's value" : "of each step's value";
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
    if (preset && kind !== 'original' && kind !== 'runs' && kind !== 'time')
      return presetCard(kind);
    switch (kind) {
      case 'original': {
        const info = h('div', { class: 'info' });
        updaters.push((s) => (info.textContent = `${runsLabel(s)} · ${timeLabelOf(s)}`));
        return h('div', { class: 'card big' }, h('div', { class: 'title' }, 'original'), info);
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
    const card = dragCards[dropFrom.group][dropFrom.kind];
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
    /**
     * Call when the settings or the view's size change: rebuilds the cards if the column changed, else only
     * updates them. `perPx` = view units per pixel at the column (the cards' sizes are in pixels).
     */
    update(s: ViewState, perPx: number) {
      const kinds = slotKinds(s);
      const theme = themeFor(s.colormap, s.colormapReversed); // the frames take its colours
      const preset = !s.analytical && s.question >= 0;
      const key = [
        kinds.join(','),
        s.statSize,
        preset ? `q${s.question}` : s.analytical,
        perPx.toFixed(5),
        theme.accent,
        theme.tf,
      ].join('|');
      // which group's two cards changed places (the normal view's pair, or a box of the analytical view)
      const orders: Record<Route, boolean> = {
        normal: s.timeFirst,
        tf: s.leftTimeFirst,
        mf: s.rightTimeFirst,
      };
      const groups: Route[] = s.analytical
        ? ['tf', 'mf']
        : !questionMode(s) && s.showStats
          ? ['normal']
          : [];
      const swapped = lastOrders
        ? groups.filter((g) => lastOrders !== null && lastOrders[g] !== orders[g])
        : [];
      lastOrders = orders;
      if (key !== layoutKey) {
        layoutKey = key;
        objects.forEach((o) => {
          o.element.remove();
          o.removeFromParent();
        });
        objects.length = 0;
        updaters = [];
        for (const g of ['normal', 'tf', 'mf'] as Route[]) dragCards[g] = {};
        const size = Math.max(0.12, 0.12 + 0.15 * (s.statSize - 0.2));
        const both = kinds.length > 4; // both routes, one under the other
        const slots = scene.layoutColumn(kinds.length, size, both ? [0, 2] : [0], perPx);
        kinds.forEach((kind, k) => {
          const el = cardFor(kind, preset);
          el.classList.add('step');
          const obj = new CSS2DObject(el);
          obj.center.set(0, 0.5);
          slots[k].card.add(obj);
          objects.push(obj);
        });
        const { leftTF, rightTF } = boxOrders(s);
        const boxFrame = (box: 'tf' | 'mf', timeFirst: boolean) => ({
          from: box === 'tf' ? 1 : 3,
          to: box === 'tf' ? 2 : 4,
          colour: frameColour(timeFirst, theme),
          el: frameLabel(
            timeFirst ? 'TIME FIRST' : 'MEMBER FIRST',
            () => store.set({ gapView: box }),
            (x) => x.gapView === box,
            `Show this box's result in the big volume (drag a card past the other to swap its order)`,
            (x) => x.gapView === (box === 'tf' ? 'mf' : 'tf'),
          ),
          onClick: () => store.set({ gapView: box }),
        });
        const frames = both
          ? [boxFrame('tf', leftTF), boxFrame('mf', rightTF)]
          : preset
            ? [
                {
                  from: 1,
                  to: 2,
                  colour: theme.accent,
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
                    from: 1,
                    to: 2,
                    colour: theme.accent,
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
        scene.setFrames(frames);
        // the TF − MF card hangs under the column, in its middle
        gapObj.position.set(scene.columnWidth / 2, scene.columnBottom - 8 * perPx, 0);
        // the swap: the two operation volumes (with their cards) glide to their new places (Unity's AnimateSwap)
        for (const g of swapped) {
          const [a, b] = groupSlots(g);
          const ya = slots[a].view.root.position.y;
          const yb = slots[b].view.root.position.y;
          scene.glide(a, yb, ya);
          scene.glide(b, ya, yb);
        }
        if (swapped.length) flyDropped();
      }
      // the data view: the TF − MF button; a question with both routes: TF − MF / TF / MF; other questions: none
      const asking = questionMode(s);
      const threeWay = s.analytical || (s.question >= 0 && s.qShowGap);
      const gapShown = asking ? threeWay : s.showStats;
      gapObj.visible = gapShown;
      gapCard.style.display = gapShown ? '' : 'none';
      gapBtn.style.display = asking ? 'none' : '';
      gapBtn.classList.toggle('lit', s.showGap);
      // the buttons name what each box is: |A − B|, A (left box), B (right box)
      const { leftTF, rightTF } = boxOrders(s);
      const nameA = orderName(leftTF);
      const nameB = orderName(rightTF);
      const texts = [`|${nameA} − ${nameB}|`, nameA, nameB];
      const tips = [
        `Show the size of the difference |${nameA} − ${nameB}| (upper box − lower box) in the big volume`,
        `Show the upper box's result (${nameA}) in the big volume`,
        `Show the lower box's result (${nameB}) in the big volume`,
      ];
      gapViewBtns.forEach((b, k) => {
        b.style.display = threeWay ? '' : 'none';
        b.textContent = texts[k];
        b.title = tips[k];
        b.classList.toggle('lit', s.gapView === (['gap', 'tf', 'mf'] as GapView[])[k]);
      });
      updaters.forEach((u) => u(s));
      // the analytical view: the chosen route's frame is lit yellow, the other dimmed (TF − MF: both in their colours)
      if (s.analytical) {
        const lit = theme.accent;
        const dim = theme.dim;
        scene.setFrameColours([
          s.gapView === 'tf' ? lit : s.gapView === 'mf' ? dim : frameColour(leftTF, theme),
          s.gapView === 'mf' ? lit : s.gapView === 'tf' ? dim : frameColour(rightTF, theme),
        ]);
      }
    },
  };

  // a box's frame: the theme's time-first colour or its member-first colour
  function frameColour(timeFirst: boolean, theme: { tf: string; mf: string }): string {
    return timeFirst ? theme.tf : theme.mf;
  }

  // clicking the route frame: the big volume shows that route's result (TF − MF off)
  function showRoute(): void {
    store.set({ showGap: false });
  }
}
