// chainCards.ts — the cards above the small volumes (the step chain), as in the Unity viewer:
//   original → δ → [MEMBER FIRST: Over Runs → Over Time]   (or TIME FIRST: Over Time → Over Runs)   TF − MF
// In the analytical view both routes are shown side by side, each with its own two operations.
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { Store } from '../app/store';
import { litRuns, litSteps, type ViewState } from '../app/state';
import type { EnsembleScene } from '../render/ensembleScene';
import {
  RUN_MENU,
  RUN_MENU_ANALYTICAL,
  TIME_MENU,
  runLabel,
  timeLabel,
  type RunOp,
  type TimeOp,
} from '../stats/ops';
import { isNoDelta } from '../stats/slide';
import { h, select, setSelect } from './dom';

export type SlotKind =
  'original' | 'delta' | 'runs' | 'time' | 'mfRuns' | 'mfTime' | 'tfTime' | 'tfRuns' | 'gap';

export interface ChainActions {
  autoKappa: () => void;
  autoDelta: () => void;
  resetDelta: () => void;
}

/** The slots shown for the current settings, in order. */
export function slotKinds(s: ViewState): SlotKind[] {
  if (s.analytical) return ['original', 'delta', 'mfRuns', 'mfTime', 'tfTime', 'tfRuns', 'gap'];
  if (!s.showStats) return ['original', 'delta'];
  const ops: SlotKind[] = s.timeFirst ? ['time', 'runs'] : ['runs', 'time'];
  return ['original', 'delta', ...ops, ...(s.showGap ? (['gap'] as SlotKind[]) : [])];
}

export function createChainCards(
  store: Store<ViewState>,
  scene: EnsembleScene,
  params: number[],
  T: number,
  act: ChainActions,
) {
  const objects: CSS2DObject[] = [];
  let layoutKey = '';
  let updaters: ((s: ViewState) => void)[] = [];
  // the TF − MF card when the gap volume is off: it sits at the end of the row
  const gapToggle = h(
    'div',
    { class: 'card gapcard', title: 'Show the order gap TF − MF as a volume' },
    'TF − MF',
  );
  gapToggle.addEventListener('click', () => store.set((s) => ({ showGap: !s.showGap })));
  const gapToggleObj = new CSS2DObject(gapToggle);
  scene.scene.add(gapToggleObj);

  function opCard(kind: 'runs' | 'time', route: 'normal' | 'mf' | 'tf'): HTMLElement {
    const isRuns = kind === 'runs';
    const menu = isRuns
      ? (route === 'normal' ? RUN_MENU : RUN_MENU_ANALYTICAL).map((m) => ({
          value: m.op,
          label: m.label,
        }))
      : (route === 'normal' ? TIME_MENU : TIME_MENU.filter((m) => m.op !== 'none')).map((m) => ({
          value: m.op,
          label: m.label,
        }));
    const key: keyof ViewState =
      route === 'normal'
        ? isRuns
          ? 'overRuns'
          : 'overTime'
        : route === 'mf'
          ? isRuns
            ? 'mfRho'
            : 'mfSigma'
          : isRuns
            ? 'tfRho'
            : 'tfSigma';
    const dd = select(menu, String(store.get()[key]), (v) =>
      store.set({ [key]: v } as Partial<ViewState>),
    );
    const info = h('div', { class: 'info' });
    const card = h(
      'div',
      { class: 'card op' },
      h('div', { class: 'kind' }, isRuns ? 'OVER RUNS' : 'OVER TIME'),
      dd,
      info,
    );
    if (route === 'normal') {
      normalCards[kind] = card;
      makeDraggable(card, kind);
    }
    updaters.push((s) => {
      setSelect(dd, String(s[key]));
      const nE = litRuns(s).length;
      const steps = litSteps(s, T);
      const op = s[key] as RunOp | TimeOp;
      const span = steps.length === 1 ? `t${steps[0]}` : `t${steps[0]}…t${steps[steps.length - 1]}`;
      info.textContent = isRuns
        ? op === 'none'
          ? `${nE} runs overlaid`
          : `${runLabel(op as RunOp)} of ${nE} runs${route === 'tf' || (route === 'normal' && s.timeFirst) ? '' : ', each step'}`
        : op === 'none'
          ? `${steps.length} step${steps.length === 1 ? '' : 's'} overlaid`
          : op === 'scrub'
            ? `at t${s.time}`
            : `${timeLabel(op as TimeOp)} over ${span}`;
    });
    return card;
  }

  // The Over Runs / Over Time cards can be dragged past each other: the card on the left comes first
  // (as RunTimeGridCardDrag.cs in Unity). The card follows the pointer, then glides back to its slot.
  const normalCards: Partial<Record<'runs' | 'time', HTMLElement>> = {};
  function makeDraggable(card: HTMLElement, kind: 'runs' | 'time'): void {
    card.classList.add('draggable');
    card.title = 'Drag past the other card to change the order';
    let start: { x: number; y: number } | null = null;
    let moved = false;
    card.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest('select, button')) return;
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
        if (timeFirst !== store.get().timeFirst) store.set({ timeFirst });
      }
      // glide back (the row may have just been rebuilt in the new order)
      card.style.transition = 'translate 0.25s ease';
      card.style.translate = '';
    };
    card.addEventListener('pointerup', end);
    card.addEventListener('pointercancel', end);
  }

  function cardFor(kind: SlotKind): HTMLElement {
    switch (kind) {
      case 'original': {
        const info = h('div', { class: 'info' });
        updaters.push((s) => {
          const steps = litSteps(s, T);
          info.textContent = `${litRuns(s).length} runs · ${steps.length === 1 ? `t${steps[0]}` : `t${steps[0]}…t${steps[steps.length - 1]}`}`;
        });
        return h('div', { class: 'card big' }, h('div', { class: 'title' }, 'original'), info);
      }
      case 'delta': {
        const title = h('div', { class: 'title' });
        updaters.push((s) => {
          const none = isNoDelta(s.delta, params);
          const allExtra = s.delta.kappa === 0;
          title.textContent = none ? 'δ = 0' : allExtra ? 'δ = auto' : 'δ = κ';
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
      case 'gap': {
        const card = h('div', { class: 'card gapcard lit route' }, 'TF − MF');
        card.addEventListener('click', () => {
          const s = store.get();
          if (s.analytical) store.set({ gapView: 'gap' });
          else store.set({ showGap: false });
        });
        updaters.push((s) => card.classList.toggle('chosen', s.analytical && s.gapView === 'gap'));
        return card;
      }
    }
  }

  // clicking the route frame: the big volume shows that route's result (TF − MF off)
  const showRoute = () => store.set({ showGap: false });

  function frameLabel(
    text: string,
    onClick: () => void,
    chosen: (s: ViewState) => boolean,
    title: string,
  ): HTMLElement {
    const el = h('div', { class: 'frame-label', title }, text);
    el.addEventListener('click', onClick);
    updaters.push((s) => el.classList.toggle('chosen', chosen(s)));
    return el;
  }

  return {
    /** call when the settings change: rebuilds the cards if the row changed, else only updates them */
    update(s: ViewState) {
      const kinds = slotKinds(s);
      const key = kinds.join(',') + '|' + s.statSize;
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
        const size = 0.2 + 0.25 * (s.statSize - 0.2);
        const gapAfter = s.analytical ? [1, 3, 5] : [1, ...(s.showGap ? [3] : [])];
        const slots = scene.layoutRow(
          kinds.length,
          Math.max(0.2, size),
          gapAfter,
          kinds.length > 5 ? 1.4 : 2.0,
        );
        kinds.forEach((kind, k) => {
          const obj = new CSS2DObject(cardFor(kind));
          obj.center.set(0.5, 1);
          slots[k].top.add(obj);
          objects.push(obj);
        });
        const frames =
          !s.analytical && !s.showStats
            ? []
            : s.analytical
              ? [
                  {
                    from: 2,
                    to: 3,
                    colour: '#4fb3ff',
                    el: frameLabel(
                      'MEMBER FIRST',
                      () => store.set({ gapView: 'mf' }),
                      (x) => x.gapView === 'mf',
                      'Show the member-first result in the big volume',
                    ),
                    onClick: () => store.set({ gapView: 'mf' }),
                  },
                  {
                    from: 4,
                    to: 5,
                    colour: '#ff9f43',
                    el: frameLabel(
                      'TIME FIRST',
                      () => store.set({ gapView: 'tf' }),
                      (x) => x.gapView === 'tf',
                      'Show the time-first result in the big volume',
                    ),
                    onClick: () => store.set({ gapView: 'tf' }),
                  },
                ]
              : [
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
                ];
        scene.setFrames(frames);
        // the TF − MF toggle sits right of the last slot when the gap volume is off
        const last = slots[slots.length - 1].view.root.position;
        gapToggleObj.position.set(last.x + Math.max(0.2, size) * 1.9, last.y, 0);
      }
      gapToggleObj.visible = !s.analytical && !s.showGap && s.showStats;
      gapToggle.style.display = gapToggleObj.visible ? '' : 'none';
      updaters.forEach((u) => u(s));
    },
  };
}
