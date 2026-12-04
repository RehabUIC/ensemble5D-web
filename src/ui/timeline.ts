// timeline.ts — the time bar (bottom): Current / All / Range, and one small card per time step.
// Current: click or drag along the cards to scrub. Range: drag to choose the steps from → to.
import type { Store } from '../app/store';
import type { TimelineMode, ViewState } from '../app/state';
import { h } from './dom';

export function createTimeline(store: Store<ViewState>, T: number) {
  const modeBtns = (['current', 'all', 'range'] as TimelineMode[]).map((m) =>
    h(
      'button',
      { class: 'btn', onclick: () => store.set({ timelineMode: m }) },
      m[0].toUpperCase() + m.slice(1),
    ),
  );
  const label = h('span', { class: 'label' });
  const strip = h('div', { class: 'time-strip' });
  const cards = Array.from({ length: T }, (_, t) => {
    const c = h('div', { class: 'time-card' });
    const every = T > 20 ? 5 : 1;
    if (t % every === 0 || t === T - 1) c.append(h('span', { class: 'tick' }, `t${t}`));
    strip.append(c);
    return c;
  });
  const root = h(
    'div',
    { class: 'timeline' },
    h('div', { class: 'modes' }, ...modeBtns, label),
    strip,
  );

  const stepAt = (clientX: number) => {
    const r = strip.getBoundingClientRect();
    return Math.min(T - 1, Math.max(0, Math.floor(((clientX - r.left) / r.width) * T)));
  };
  let dragFrom: number | null = null;
  strip.addEventListener('pointerdown', (e) => {
    strip.setPointerCapture(e.pointerId);
    const t = stepAt(e.clientX);
    const s = store.get();
    if (s.timelineMode === 'range') {
      dragFrom = t;
      store.set({ rangeFrom: t, rangeTo: t, time: t });
    } else {
      dragFrom = t;
      store.set({ time: t });
    }
  });
  strip.addEventListener('pointermove', (e) => {
    if (dragFrom === null) return;
    const t = stepAt(e.clientX);
    if (store.get().timelineMode === 'range') store.set({ rangeFrom: dragFrom, rangeTo: t });
    else store.set({ time: t });
  });
  strip.addEventListener('pointerup', () => (dragFrom = null));

  // arrow keys step through time
  window.addEventListener('keydown', (e) => {
    if (
      (e.target as HTMLElement).tagName === 'INPUT' ||
      (e.target as HTMLElement).tagName === 'SELECT'
    )
      return;
    if (e.key === 'ArrowRight') store.set((s) => ({ time: Math.min(T - 1, s.time + 1) }));
    if (e.key === 'ArrowLeft') store.set((s) => ({ time: Math.max(0, s.time - 1) }));
  });

  return {
    root,
    /** width in pixels, so it ends left of the settings panel */
    setWidth(px: number) {
      strip.style.width = `${Math.max(px, 200)}px`;
    },
    update(s: ViewState) {
      modeBtns.forEach((b, k) =>
        b.classList.toggle('lit', ['current', 'all', 'range'][k] === s.timelineMode),
      );
      const a = Math.min(s.rangeFrom, s.rangeTo);
      const b = Math.max(s.rangeFrom, s.rangeTo);
      cards.forEach((c, t) => {
        const lit =
          s.timelineMode === 'all' ||
          (s.timelineMode === 'range' ? t >= a && t <= b : t === s.time);
        c.classList.toggle('lit', lit);
        c.classList.toggle('now', t === s.time && s.timelineMode !== 'current');
      });
      label.textContent =
        s.timelineMode === 'current'
          ? `t${s.time}`
          : s.timelineMode === 'all'
            ? 'all time steps'
            : `t${a} … t${b}`;
    },
  };
}
