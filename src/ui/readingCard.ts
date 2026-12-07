// readingCard.ts — the Reading card (a banner under the top bar): what the statistic on the big volume shows, in words.
// It follows the Over Runs / Over Time menus, their order and TF − MF; the sentences are in stats/readings.ts.
import { litRuns, litSteps, shownStatistic, type RouteOps, type ViewState } from '../app/state';
import { runLabel, timeLabel } from '../stats/ops';
import { describeGap, describeRoute, type Order, type ReadingContext } from '../stats/readings';
import { h } from './dom';

export interface ReadingLine {
  order: Order;
  /** the route's two steps, e.g. "mean over runs → max over time" */
  steps: string;
  /** completes "Shows …" */
  text: string;
}

export interface ReadingView {
  /** what is on the big volume: one route or the gap */
  kind: 'mf' | 'tf' | 'gap';
  title: string;
  /** the route's two steps (empty for the gap: its routes are listed below) */
  steps: string;
  /** completes "Shows …" */
  text: string;
  /** the gap's two routes */
  routes: ReadingLine[];
  notes: string[];
}

const ORDER_NAME: Record<Order, string> = { mf: 'MEMBER FIRST', tf: 'TIME FIRST' };

/** What the big volume's statistic shows; null while the big volume shows the data itself. */
export function readingOf(s: ViewState, runNames: string[], T: number): ReadingView | null {
  const shown = shownStatistic(s);
  if (!shown) return null;
  const lit = litRuns(s);
  const ctx: ReadingContext = {
    runs: lit.length,
    steps: litSteps(s, T).length,
    onlyRun: lit.length === 1 ? runNames[lit[0]] : undefined,
  };
  const stepsOf = (r: RouteOps, order: Order): string => {
    const runs =
      r.rho === 'one'
        ? `run ${runNames[r.oneRun] ?? ''}`
        : r.rho === 'none'
          ? 'runs overlaid'
          : r.rho === 'slope'
            ? 'slope over p'
            : `${runLabel(r.rho)} over runs`;
    const time =
      r.sigma === 'scrub'
        ? `at t${s.time}`
        : r.sigma === 'argmax'
          ? 'peak time'
          : r.sigma === 'none'
            ? 'steps overlaid'
            : `${timeLabel(r.sigma)} over time`;
    return order === 'mf' ? `${runs} → ${time}` : `${time} → ${runs}`;
  };
  const spec = (r: RouteOps) => ({ rho: r.rho, sigma: r.sigma, runName: runNames[r.oneRun] });

  if (shown.kind === 'route') {
    const d = describeRoute({ ...spec(shown), order: shown.order }, ctx);
    return {
      kind: shown.order,
      title: ORDER_NAME[shown.order],
      steps: stepsOf(shown, shown.order),
      text: d.text,
      routes: [],
      notes: d.notes,
    };
  }
  const g = describeGap(spec(shown.tf), spec(shown.mf), ctx);
  return {
    kind: 'gap',
    title: 'TF − MF',
    steps: 'the order gap',
    text: g.text,
    routes: [
      { order: 'tf', steps: stepsOf(shown.tf, 'tf'), text: g.tf.text },
      { order: 'mf', steps: stepsOf(shown.mf, 'mf'), text: g.mf.text },
    ],
    notes: [...new Set([...g.notes, ...g.tf.notes, ...g.mf.notes])],
  };
}

/** The reading as plain lines (the Analysis tab's Answer). */
export function readingText(r: ReadingView): string {
  return [
    `→ ${r.title} shows ${r.text}.`,
    ...r.routes.map((l) => `${l.order.toUpperCase()}  ${l.steps}: ${l.text}.`),
    ...r.notes,
  ].join('\n');
}

export function createReadingCard(runNames: string[], T: number) {
  const title = h('span', { class: 'route' });
  const steps = h('span', { class: 'steps' });
  const text = h('div', { class: 'text' });
  const routes = h('div', { class: 'routes' });
  const notes = h('div', { class: 'notes' });
  const root = h(
    'div',
    { class: 'reading', title: 'What the statistic on the big volume shows' },
    h('div', { class: 'head' }, title, steps),
    text,
    routes,
    notes,
  );
  let last = '';
  return {
    root,
    /** the widest it may be: the view's free width (pixels) */
    setWidth(px: number) {
      root.style.maxWidth = `${Math.max(px, 200)}px`;
    },
    update(s: ViewState) {
      const r = s.showReading ? readingOf(s, runNames, T) : null;
      const key = JSON.stringify(r);
      if (key === last) return;
      last = key;
      root.style.display = r ? '' : 'none';
      if (!r) return;
      root.dataset.kind = r.kind;
      title.textContent = r.title;
      steps.textContent = r.steps;
      text.textContent = `Shows ${r.text}.`;
      routes.replaceChildren(
        ...r.routes.map((l) =>
          h(
            'div',
            { class: `line ${l.order}` },
            h('b', {}, l.order.toUpperCase()),
            h('span', { class: 'steps' }, `${l.steps}:`),
            ` ${l.text}.`,
          ),
        ),
      );
      notes.replaceChildren(...r.notes.map((n) => h('div', {}, n)));
    },
  };
}
