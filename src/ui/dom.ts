// dom.ts — small helpers for building page elements in code.

type Attrs = { [name: string]: string | number | boolean | undefined | ((e: MouseEvent) => void) };

/** h('div', { class: 'x' }, 'text', child) → <div class="x">text<child></div> */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k === 'onclick') el.addEventListener('click', v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (k === 'style') el.setAttribute('style', String(v));
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

/** A select (dropdown) with options; calls onChange with the chosen value. */
export function select<T extends string>(
  options: { value: T; label: string }[],
  value: T,
  onChange: (v: T) => void,
  cls = 'dd',
): HTMLSelectElement {
  const el = h('select', { class: cls });
  for (const o of options) el.append(h('option', { value: o.value }, o.label));
  el.value = value;
  el.addEventListener('change', () => onChange(el.value as T));
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
  return el;
}

/** Keeps a select showing `value` without firing its change event. */
export function setSelect(el: HTMLSelectElement, value: string): void {
  if (el.value !== value) el.value = value;
}

/** Format a number for a table cell or card. */
export function fmt(x: number, digits = 2): string {
  if (x === undefined || Number.isNaN(x)) return '—';
  return x.toFixed(digits);
}
