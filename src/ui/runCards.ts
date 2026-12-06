// runCards.ts — the column of run cards (bottom left): click a card to select or deselect a run,
// or drag over several cards; double-click a card to keep only that run; None / All above. The dot shows whether the run has data at the picked voxel.
import type { Store } from '../app/store';
import { runColour, type ViewState } from '../app/state';
import { h } from './dom';

export function createRunCards(store: Store<ViewState>, names: string[]) {
  const list = h('div', { class: 'list' });
  const setAll = (on: boolean) => store.set((s) => ({ runSelected: s.runSelected.map(() => on) }));
  const root = h(
    'div',
    { class: 'runs' },
    h(
      'div',
      { class: 'row' },
      h('button', { class: 'btn', onclick: () => setAll(false) }, 'None'),
      h('button', { class: 'btn', onclick: () => setAll(true) }, 'All'),
    ),
    list,
  );

  const cards = names.map((name, e) => {
    const card = h(
      'div',
      { class: 'run-card', title: name },
      h('span', { class: 'swatch', style: `background:${runColour(e)}` }),
      name,
      h('span', { class: 'dot' }),
    );
    list.append(card);
    return card;
  });

  // press on a card: it flips; dragging over more cards gives them the same state
  let target: boolean | null = null;
  const apply = (e: number) => {
    if (target === null) return;
    const s = store.get();
    if (s.runSelected[e] === target) return;
    const next = [...s.runSelected];
    next[e] = target;
    store.set({ runSelected: next });
  };
  // a double click on a run: only that run is selected, all others deselected (as in Unity)
  let lastPress = -1;
  let lastTime = 0;
  cards.forEach((card, e) => {
    card.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      const now = performance.now();
      if (e === lastPress && now - lastTime < 350) {
        lastPress = -1;
        target = true;
        store.set((s) => ({ runSelected: s.runSelected.map((_, k) => k === e) }));
        return;
      }
      lastPress = e;
      lastTime = now;
      target = !store.get().runSelected[e];
      apply(e);
    });
    card.addEventListener('pointerenter', () => apply(e));
  });
  window.addEventListener('pointerup', () => (target = null));

  return {
    root,
    /** dots: 0 no data here (grey), 1 has data (green) */
    update(s: ViewState, dots: number[] | null) {
      cards.forEach((card, e) => {
        card.classList.toggle('lit', s.runSelected[e]);
        const dot = card.querySelector<HTMLElement>('.dot')!;
        dot.style.display = dots ? '' : 'none';
        if (dots) dot.style.background = dots[e] ? 'var(--dot-green)' : 'var(--dot-grey)';
      });
    },
  };
}
