// controls.ts — option rows bound to the settings: a slider, a checkbox, a row of choice buttons.
// Each control knows how to show the current settings (sync) and how to change them (store.set).
import type { Store } from '../app/store';
import type { ViewState } from '../app/state';
import { h, select, setSelect } from './dom';

export interface Control {
  el: HTMLElement;
  sync: (s: ViewState) => void;
}

type NumKey = { [K in keyof ViewState]: ViewState[K] extends number ? K : never }[keyof ViewState];
type BoolKey = {
  [K in keyof ViewState]: ViewState[K] extends boolean ? K : never;
}[keyof ViewState];

/** A slider for a number setting. `text(v)` writes its label, e.g. v => `Opacity ${v.toFixed(2)}`. */
export function slider(
  store: Store<ViewState>,
  key: NumKey,
  text: (v: number) => string,
  min: number,
  max: number,
  step: number,
): Control {
  return sliderOf(
    store,
    (s) => s[key] as number,
    (v) => store.set({ [key]: v } as Partial<ViewState>),
    text,
    min,
    max,
    step,
  );
}

/** A slider with its own getter and setter (for nested settings such as the crop box). */
export function sliderOf(
  _store: Store<ViewState>,
  get: (s: ViewState) => number,
  set: (v: number) => void,
  text: (v: number) => string,
  min: number,
  max: number,
  step: number,
): Control {
  const lbl = h('span', { class: 'lbl' });
  const input = h('input', { type: 'range', min, max, step });
  input.addEventListener('input', () => set(Number(input.value)));
  return {
    el: h('label', { class: 'opt' }, lbl, input),
    sync(s) {
      const v = get(s);
      if (document.activeElement !== input) input.value = String(v);
      lbl.textContent = text(v);
    },
  };
}

/** One slider with two knobs: the left one sets the minimum, the right one the maximum. */
export function rangeSlider(
  get: (s: ViewState) => [number, number],
  set: (lo: number, hi: number) => void,
  text: (lo: number, hi: number) => string,
  min: number,
  max: number,
  step: number,
): Control {
  const lbl = h('span', { class: 'lbl' });
  const low = h('input', { type: 'range', min, max, step });
  const high = h('input', { type: 'range', min, max, step });
  const fill = h('div', { class: 'range-fill' });
  const send = (moved: 'low' | 'high') => {
    let a = Number(low.value);
    let b = Number(high.value);
    if (a > b - step) {
      // the knobs may not cross: push back the one being dragged
      if (moved === 'low') a = b - step;
      else b = a + step;
      low.value = String(a);
      high.value = String(b);
    }
    set(Math.max(min, a), Math.min(max, b));
  };
  low.addEventListener('input', () => send('low'));
  high.addEventListener('input', () => send('high'));
  return {
    el: h('div', { class: 'opt' }, lbl, h('div', { class: 'range2' }, fill, low, high)),
    sync(s) {
      const [a, b] = get(s);
      if (document.activeElement !== low) low.value = String(a);
      if (document.activeElement !== high) high.value = String(b);
      const span = max - min;
      fill.style.left = `${((a - min) / span) * 100}%`;
      fill.style.right = `${100 - ((b - min) / span) * 100}%`;
      // when the knobs meet at the right end, keep the left one on top so it can still be dragged back
      low.style.zIndex = a > min + span / 2 ? '2' : '1';
      lbl.textContent = text(a, b);
    },
  };
}

export function check(store: Store<ViewState>, key: BoolKey, text: string): Control {
  const input = h('input', { type: 'checkbox' });
  input.addEventListener('change', () => store.set({ [key]: input.checked } as Partial<ViewState>));
  return {
    el: h('label', { class: 'opt check' }, input, text),
    sync(s) {
      input.checked = s[key] as boolean;
    },
  };
}

/** A row of buttons; the one whose `isOn` is true is lit. */
export function choices(
  items: { label: string; onClick: () => void; isOn?: (s: ViewState) => boolean }[],
  label?: string | ((s: ViewState) => string),
): Control {
  const btns = items.map((it) => h('button', { class: 'btn', onclick: it.onClick }, it.label));
  const lbl = label ? h('span', { class: 'lbl' }, typeof label === 'string' ? label : '') : null;
  return {
    el: h('div', { class: 'opt' }, lbl, h('div', { class: 'btnrow' }, ...btns)),
    sync(s) {
      if (lbl && typeof label === 'function') lbl.textContent = label(s);
      btns.forEach((b, k) => b.classList.toggle('lit', !!items[k].isOn?.(s)));
    },
  };
}

export function section(title: string): Control {
  return { el: h('div', { class: 'section' }, title), sync: () => {} };
}

export function note(text: (s: ViewState) => string): Control {
  const el = h('div', { class: 'note' });
  return { el, sync: (s) => (el.textContent = text(s)) };
}

/** Any element with its own sync. */
export function custom(el: HTMLElement, sync: (s: ViewState) => void = () => {}): Control {
  return { el, sync };
}

/** A dropdown with a label in front; options with `disabled` show but cannot be chosen. */
export function dropdown<T extends string>(
  label: string,
  options: { value: T; label: string; disabled?: boolean }[],
  get: (s: ViewState) => T,
  set: (v: T) => void,
): Control {
  const el = select(options, options[0].value, set);
  options.forEach((o, i) => {
    if (o.disabled) el.options[i].disabled = true;
  });
  return {
    el: h('label', { class: 'opt row' }, h('span', { class: 'lbl' }, label), el),
    sync: (s) => {
      if (document.activeElement !== el) setSelect(el, get(s));
    },
  };
}

/** Rows shown only while `when` is true. */
export function group(when: (s: ViewState) => boolean, rows: Control[]): Control {
  const el = h('div', { class: 'group' }, ...rows.map((r) => r.el));
  return {
    el,
    sync(s) {
      const on = when(s);
      el.style.display = on ? '' : 'none';
      if (on) rows.forEach((r) => r.sync(s));
    },
  };
}

/** Shows the controls only while `show` is true (e.g. the lighting rows only in a lit render mode). */
export function when(show: (s: ViewState) => boolean, ...controls: Control[]): Control[] {
  return controls.map((c) => ({
    el: c.el,
    sync(s) {
      const on = show(s);
      c.el.style.display = on ? '' : 'none';
      if (on) c.sync(s);
    },
  }));
}
