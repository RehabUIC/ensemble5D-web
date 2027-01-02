// readingCard.ts — the Reading card (bottom right, above the timeline): the statistic on the big volume, in words.
// From the top: what number each voxel holds (the operations spelled out), how to read the picture ("Shows …"),
// and the colour scale: the colour map with the values at its two ends and the kind of number it runs over.
// It follows the Over Runs / Over Time menus, their order and TF − MF; the sentences are in stats/readings.ts.
import { litRuns, litSteps, shownStatistic, type RouteOps, type ViewState } from '../app/state';
import { runLabel, timeLabel } from '../stats/ops';
import {
  describeBoxes,
  describeGap,
  describeRoute,
  type Order,
  type ReadingContext,
} from '../stats/readings';
import { LUT_SIZE, colormapBytes } from '../render/colormaps';
import { h } from './dom';
import { short } from './transferPreview';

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
  /** what number each voxel holds, a full sentence ('' when there is nothing) */
  holds: string;
  /** the kind of number the colour scale runs over */
  quantity: string;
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
    h: s.fracH,
    time: s.time,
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
          : r.sigma === 'onset'
            ? 'onset time'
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
      holds: d.holds,
      quantity: d.quantity,
      routes: [],
      notes: d.notes,
    };
  }
  const [oa, ob] = shown.orders ?? ['tf', 'mf'];
  if (oa !== 'tf' || ob !== 'mf') {
    // the analytical view with its boxes in other orders (TF–TF, MF–MF or MF–TF): |A − B|, not the order gap
    const A = oa.toUpperCase();
    const B = ob.toUpperCase();
    const g = describeBoxes(
      { ...spec(shown.tf), order: oa },
      { ...spec(shown.mf), order: ob },
      ctx,
    );
    return {
      kind: 'gap',
      title: `|${A} − ${B}|`,
      steps: 'the difference of the two boxes',
      text: g.text,
      holds: g.holds,
      quantity: g.quantity,
      routes: [
        { order: oa, steps: stepsOf(shown.tf, oa), text: g.a.text },
        { order: ob, steps: stepsOf(shown.mf, ob), text: g.b.text },
      ],
      notes: [...new Set([...g.notes, ...g.a.notes, ...g.b.notes])],
    };
  }
  const g = describeGap(spec(shown.tf), spec(shown.mf), ctx);
  return {
    kind: 'gap',
    title: 'TF − MF',
    steps: 'the order gap',
    text: g.text,
    holds: g.holds,
    quantity: g.quantity,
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
    ...(r.holds ? [r.holds] : []),
    `→ ${r.title} shows ${r.text}.`,
    ...r.routes.map((l) => `${l.order.toUpperCase()}  ${l.steps}: ${l.text}.`),
    ...r.notes,
  ].join('\n');
}

export function createReadingCard(runNames: string[], T: number) {
  const title = h('span', { class: 'route' });
  const steps = h('span', { class: 'steps' });
  const holds = h('div', { class: 'holds' });
  const text = h('div', { class: 'text' });
  // the colour scale: low end, the colour map, high end; under it, what the colour stands for
  const lo = h('span', {});
  const bar = h('div', { class: 'bar' });
  const hi = h('span', {});
  const caption = h('div', { class: 'caption' });
  const legend = h('div', { class: 'legend' }, h('div', { class: 'scale' }, lo, bar, hi), caption);
  let scale = { vMin: 0, vMax: 1 };
  const routes = h('div', { class: 'routes' });
  const notes = h('div', { class: 'notes' });
  const root = h(
    'div',
    { class: 'reading', title: 'What the statistic on the big volume shows' },
    h('div', { class: 'head' }, title, steps),
    holds,
    text,
    legend,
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
    /** the colour range the big volume is drawn with (call before update) */
    setScale(vMin: number, vMax: number) {
      scale = { vMin, vMax };
    },
    update(s: ViewState) {
      const r = s.showReading ? readingOf(s, runNames, T) : null;
      const key = JSON.stringify([r, scale, s.colormap, s.colormapReversed]);
      if (key === last) return;
      last = key;
      root.style.display = r ? '' : 'none';
      if (!r) return;
      root.dataset.kind = r.kind;
      title.textContent = r.title;
      steps.textContent = r.steps;
      holds.textContent = r.holds;
      holds.style.display = r.holds ? '' : 'none';
      text.textContent = `Shows ${r.text}.`;
      legend.style.display = r.quantity ? '' : 'none';
      const lut = colormapBytes(s.colormap, s.colormapReversed);
      const stops = Array.from({ length: 17 }, (_, k) => {
        const i = Math.round((k / 16) * (LUT_SIZE - 1)) * 4;
        return `rgb(${lut[i]},${lut[i + 1]},${lut[i + 2]})`;
      });
      bar.style.background = `linear-gradient(to right, ${stops.join(',')})`;
      const isTime = r.quantity === 'time step';
      // a peak time is drawn from the first shown step to the last, not on a scale of values
      lo.textContent = isTime ? 'early' : `low · ${short(scale.vMin)}`;
      hi.textContent = isTime ? 'late' : `${short(scale.vMax)} and above · high`;
      caption.textContent = `colour = ${r.quantity}`;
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
