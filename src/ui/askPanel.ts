// askPanel.ts — the Ask box at the top of the Analysis tab: type a question; the AI sets the Analytical view's
// cards (Over Runs / Over Time, both boxes) and what the big volume shows, then explains the picked voxel's numbers.
// The AI runs in Ollama on this computer (see ask.ts); without Ollama the box says so and nothing else changes.
import {
  DEFAULT_SERVER,
  explain,
  factsOf,
  planOf,
  unknownNumbers,
  type Numbers,
  type Plan,
} from '../ask/ask';
import { h } from './dom';

export interface AskActions {
  /** sets the viewer to the plan (the Analytical view, all time steps) */
  applyPlan: (p: Plan) => void;
  /** the picked voxel's numbers under the current settings */
  numbers: () => Numbers;
}

const SERVER_KEY = 'ensemble5d.ollamaServer';

export function createAskPanel(act: AskActions): HTMLElement {
  const input = h('input', {
    type: 'text',
    class: 'ask-input',
    placeholder: 'e.g. Where do the runs disagree most at their peak?',
  });
  const askBtn = h('button', { class: 'btn' }, 'Ask');
  const status = h('div', { class: 'note' });
  const planEl = h('div', { class: 'ask-line' });
  const numbersEl = h('div', { class: 'ask-line mono' });
  const answerEl = h('div', { class: 'ask-answer' });
  const checkEl = h('div', { class: 'ask-line' });
  const result = h('div', { class: 'ask-result' }, planEl, numbersEl, answerEl, checkEl);
  result.style.display = 'none';

  let saved = '';
  try {
    saved = localStorage.getItem(SERVER_KEY) ?? '';
  } catch {
    /* no storage here: use the default */
  }
  const server = h('input', {
    type: 'text',
    class: 'ask-input small',
    value: saved || DEFAULT_SERVER,
  });
  server.addEventListener('change', () => {
    try {
      localStorage.setItem(SERVER_KEY, server.value.trim());
    } catch {
      /* not kept: fine */
    }
  });
  // typing in the boxes must not reach the viewer's keyboard / mouse controls
  for (const el of [input, server]) {
    el.addEventListener('keydown', (e) => e.stopPropagation());
    el.addEventListener('pointerdown', (e) => e.stopPropagation());
  }

  let asking = 0; // only the latest question's answer is shown
  async function ask(): Promise<void> {
    const q = input.value.trim();
    if (!q) return;
    const id = ++asking;
    const base = server.value.trim() || DEFAULT_SERVER;
    askBtn.disabled = true;
    result.style.display = '';
    planEl.textContent = 'Plan: …';
    numbersEl.textContent = '';
    answerEl.textContent = '';
    checkEl.textContent = '';
    checkEl.className = 'ask-line';
    status.textContent = 'Planning …';
    try {
      const plan = await planOf(base, q);
      if (id !== asking) return;
      planEl.textContent = `Plan: over runs ${plan.over_runs} · over time ${plan.over_time} · show ${plan.show}`;
      act.applyPlan(plan);
      await new Promise((r) => requestAnimationFrame(() => r(null))); // the viewer recomputes first
      const facts = factsOf(plan, act.numbers());
      numbersEl.textContent = Object.entries(facts.facts)
        .filter(([k]) => k.includes('value') || k === 'order_gap' || k === 'picked_voxel')
        .map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`)
        .join('\n');
      status.textContent = 'Writing the explanation …';
      const answer = await explain(base, q, facts);
      if (id !== asking) return;
      answerEl.textContent = answer;
      const bad = unknownNumbers(answer, facts.facts);
      checkEl.textContent = bad.length
        ? `Check: numbers not in the computed facts: ${bad.join(', ')}`
        : 'Check: OK, every number comes from the computed facts';
      checkEl.classList.toggle('warn', bad.length > 0);
      checkEl.classList.toggle('ok', bad.length === 0);
      status.textContent = 'Pick another voxel and ask again to compare.';
    } catch (err) {
      if (id !== asking) return;
      status.textContent = '';
      planEl.textContent = '';
      answerEl.textContent =
        `Could not reach Ollama at ${base}. Is it running on this computer, with the models ` +
        `crossfold2 and qwen3:8b, and is this site allowed (OLLAMA_ORIGINS)? (${String(err)})`;
    } finally {
      if (id === asking) askBtn.disabled = false;
    }
  }
  askBtn.addEventListener('click', () => void ask());
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void ask();
  });

  return h(
    'div',
    { class: 'ask' },
    h('div', { class: 'ask-row' }, input, askBtn),
    status,
    result,
    h('div', { class: 'note' }, 'Ollama address'),
    server,
  );
}
