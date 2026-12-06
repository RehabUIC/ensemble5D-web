// controls.ts — option rows bound to the settings: a slider, a checkbox, a row of choice buttons.
// Each control knows how to show the current settings (sync) and how to change them (store.set).
import type { Store } from '../app/store';
import type { ViewState } from '../app/state';
import { h } from './dom';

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
