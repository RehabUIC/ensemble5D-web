// ask.ts — "Ask": a question in plain words → the viewer's settings → numbers → a short explanation.
//   [1] the planner model (Ollama, "crossfold3") turns the question into a plan: over runs, over time, what to show
//   [2] the viewer applies the plan (the Analytical view's two boxes) and computes the picked voxel's numbers
//   [3] the facts: the numbers in words (no AI), e.g. "TF and MF are the same here: the order does not matter"
//   [4] the writer model (Ollama, "qwen3:8b") writes 1–2 sentences from the facts only
//   [5] the check: every number in the sentence must come from the facts
// Ollama runs on the user's own computer; the page talks to it at `server` (default http://localhost:11434).
import type { RunOp, TimeOp } from '../stats/ops';

export const DEFAULT_SERVER = 'http://localhost:11434';
export const PLANNER_MODEL = 'crossfold3'; // Qwen3-4B fine-tuned on the plans (CrossfoldAI/training)
export const WRITER_MODEL = 'qwen3:8b';

export const ASK_RUN_OPS = ['mean', 'max', 'min', 'median', 'std', 'slope'] as const;
export const ASK_TIME_OPS = ['mean', 'max', 'min', 'median', 'std', 'argmax'] as const;
export const ASK_SHOW = ['TF', 'MF', 'gap'] as const;

export interface Plan {
  over_runs: (typeof ASK_RUN_OPS)[number] & RunOp;
  over_time: (typeof ASK_TIME_OPS)[number] & TimeOp;
  show: (typeof ASK_SHOW)[number];
}

/** The answer's exact shape: Ollama can only return these keys with these values. */
export const PLAN_SCHEMA = {
  type: 'object',
  properties: {
    over_runs: { type: 'string', enum: [...ASK_RUN_OPS] },
    over_time: { type: 'string', enum: [...ASK_TIME_OPS] },
    show: { type: 'string', enum: [...ASK_SHOW] },
  },
  required: ['over_runs', 'over_time', 'show'],
};

/** Reads a plan from the model's reply; null when it is not one. */
export function parsePlan(text: string): Plan | null {
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
  const r = o.over_runs as Plan['over_runs'];
  const t = o.over_time as Plan['over_time'];
  const s = o.show as Plan['show'];
  if (!ASK_RUN_OPS.includes(r) || !ASK_TIME_OPS.includes(t) || !ASK_SHOW.includes(s)) return null;
  return { over_runs: r, over_time: t, show: s };
}

// ---------------------------------------------------------------- the numbers in words

/** What the picked voxel's two boxes gave, as the viewer computed them. */
export interface Numbers {
  voxel: [number, number, number];
  runs: number;
  steps: number;
  /** time first (left box) and member first (right box) at the picked voxel */
  tf: number;
  mf: number;
}

const RUN_WORDS: Record<Plan['over_runs'], string> = {
  mean: 'the average across runs',
  max: 'the highest across runs',
  min: 'the lowest across runs',
  median: 'the median across runs',
  std: 'the spread (std) across runs',
  slope: 'the trend with the run parameter p',
};
const TIME_WORDS: Record<Plan['over_time'], string> = {
  mean: 'average over time',
  max: 'peak value',
  min: 'lowest value',
  median: 'median over time',
  std: 'fluctuation over time',
  argmax: 'peak time',
};

const r3 = (x: number) => Math.round(x * 1000) / 1000;

/**
 * argmax gives (step + 1) / n (ops.ts): a single time becomes a step number, a spread or a trend becomes steps.
 * Other operations keep the data's own value.
 */
function readable(v: number, p: Plan, steps: number): { value: number; unit: string } {
  if (p.over_time !== 'argmax') return { value: r3(v), unit: '' };
  if (p.over_runs === 'std' || p.over_runs === 'slope')
    return {
      value: r3(v * steps),
      unit: p.over_runs === 'slope' ? 'time steps per unit p' : 'time steps',
    };
  return { value: r3(v * steps - 1), unit: 'time step index (0 = first step)' };
}

export interface Facts {
  facts: Record<string, string | number>;
  findings: string[];
}

/** The numbers of a plan as facts and plain findings (no AI). */
export function factsOf(p: Plan, n: Numbers): Facts {
  const tf = readable(n.tf, p, n.steps);
  const mf = readable(n.mf, p, n.steps);
  const gap = r3(Math.abs(tf.value - mf.value));
  const unit = tf.unit ? ` (${tf.unit})` : '';
  const facts: Record<string, string | number> = {
    picked_voxel: `(${n.voxel.join(', ')})`,
    runs_used: n.runs,
    time_steps_used: n.steps,
    time_first_meaning: `${RUN_WORDS[p.over_runs]} of each run's own ${TIME_WORDS[p.over_time]}`,
    member_first_meaning: `the ${TIME_WORDS[p.over_time]} of ${RUN_WORDS[p.over_runs]}, taken at each time step`,
    ['time_first_value' + unit]: tf.value,
    ['member_first_value' + unit]: mf.value,
    order_gap: gap,
    shown_in_the_viewer:
      p.show === 'TF'
        ? 'the time-first result'
        : p.show === 'MF'
          ? 'the member-first result'
          : 'the order gap',
  };
  const findings: string[] = [];
  if (!Number.isFinite(n.tf) || !Number.isFinite(n.mf)) {
    findings.push('there is no clear signal at this voxel, so the result is not defined here');
    return { facts, findings };
  }
  const big = Math.max(Math.abs(tf.value), Math.abs(mf.value), 1e-9);
  if (gap <= 0.05 * big)
    findings.push(
      'time first and member first give about the same value: the order does not matter here',
    );
  else
    findings.push(
      `the order matters here: time first is ${tf.value > mf.value ? 'larger' : 'smaller'} than member first`,
    );
  return { facts, findings };
}

// ---------------------------------------------------------------- the check

/** Numbers in the answer that do not come from the facts (a rounded fact counts). */
export function unknownNumbers(answer: string, facts: Record<string, string | number>): number[] {
  const known: number[] = [];
  for (const v of Object.values(facts)) {
    if (typeof v === 'number') known.push(v, Math.abs(v));
    else for (const m of v.match(/-?\d+(?:\.\d+)?/g) ?? []) known.push(Number(m));
  }
  for (let i = 0; i <= 10; i++) known.push(i); // small counts ("two steps", "1–2")
  const found = answer.match(/-?\d+(?:\.\d+)?/g) ?? [];
  return found
    .filter((s) => {
      const x = Number(s);
      const dec = s.split('.')[1]?.length ?? 0;
      const tol = 0.5 * 10 ** -dec + 1e-9; // 0.24 matches 0.243, 0.2 matches 0.24
      return !known.some((k) => Math.abs(Math.abs(x) - Math.abs(k)) <= tol);
    })
    .map(Number);
}

// ---------------------------------------------------------------- Ollama

async function chat(server: string, body: Record<string, unknown>): Promise<string> {
  const res = await fetch(server.replace(/\/+$/, '') + '/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stream: false, think: false, options: { temperature: 0 }, ...body }),
  });
  if (!res.ok) throw new Error(`Ollama answered ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as { message?: { content?: string } };
  return (data.message?.content ?? '').trim();
}

export async function planOf(server: string, question: string): Promise<Plan> {
  const text = await chat(server, {
    model: PLANNER_MODEL,
    messages: [{ role: 'user', content: question }],
    format: PLAN_SCHEMA,
  });
  const p = parsePlan(text);
  if (!p) throw new Error(`the planner gave no usable plan: ${text}`);
  return p;
}

const WRITER_SYSTEM =
  'You explain ensemble visualization results to a scientist. Use ONLY the facts and findings given. ' +
  'Never add numbers that are not in the facts. Answer the question directly in 1-2 plain sentences.';

export function explain(server: string, question: string, f: Facts): Promise<string> {
  return chat(server, {
    model: WRITER_MODEL,
    messages: [
      { role: 'system', content: WRITER_SYSTEM },
      {
        role: 'user',
        content: `Question: ${question}\nFacts: ${JSON.stringify(f.facts)}\nFindings: ${JSON.stringify(f.findings)}`,
      },
    ],
  });
}
