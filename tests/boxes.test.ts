import { describe, expect, it } from 'vitest';
import { Computer, questionInputs } from '../src/app/compute';
import { initialState, type ViewState } from '../src/app/state';
import { makeEnsemble } from '../src/data/ensemble';
import { runChain, type StatsBackend } from '../src/backend/job';

// 3 runs × 6 steps × 2 voxels; voxel 0 = three runs peaking at different times, voxel 1 flat
const runsV0 = [
  [0.1, 0.9, 0.45, 0.2, 0.1, 0.05],
  [0.1, 0.25, 0.5, 0.85, 0.35, 0.1],
  [0.05, 0.1, 0.2, 0.4, 0.65, 0.95],
];
const M = 3;
const T = 6;
const data = new Float32Array(M * T * 2);
for (let e = 0; e < M; e++)
  for (let t = 0; t < T; t++) {
    data[(e * T + t) * 2 + 0] = runsV0[e][t];
    data[(e * T + t) * 2 + 1] = 0.3;
  }
const ens = makeEnsemble({ M, T, X: 2, Y: 1, Z: 1, data_min: 0, data_max: 1, data_file: '' }, data);
const tfMeanMax = (0.9 + 0.85 + 0.95) / 3; // mean of each run's max
const mfMeanMax = Math.max(...runsV0[0].map((_, t) => (runsV0[0][t] + runsV0[1][t] + runsV0[2][t]) / 3));

// the statistics run through a back end (asynchronous): here the main thread, and the test waits for the results
const mainThread: StatsBackend = {
  kind: 'main',
  label: 'test',
  chain: async (job) => runChain(job.ens, job),
  dispose: () => undefined,
};
const computer = () => new Computer(ens, mainThread, () => undefined);
async function settled(c: Computer, s: ViewState) {
  let out = c.run(s);
  for (let i = 0; i < 100 && (c.busy || !out.tf || !out.mf || !out.gap); i++) {
    await new Promise((r) => setTimeout(r, 0));
    out = c.run(s);
  }
  return out;
}

const analytical = (o: Partial<ViewState>): ViewState => ({
  ...initialState(ens, 'test'),
  analytical: true,
  showStats: true,
  timelineMode: 'all',
  ...o,
});

describe('analytical view: each box in its own order', () => {
  it('default: left time first, right member first, gap = |TF − MF|', async () => {
    const c = await settled(computer(), analytical({}));
    expect(c.tf!.final.values[0]).toBeCloseTo(tfMeanMax, 5);
    expect(c.mf!.final.values[0]).toBeCloseTo(mfMeanMax, 5);
    expect(c.gap!.values[0]).toBeCloseTo(Math.abs(tfMeanMax - mfMeanMax), 5);
  });
  it('both time first (same operations): no gap', async () => {
    const c = await settled(computer(), analytical({ rightTimeFirst: true }));
    expect(c.mf!.final.values[0]).toBeCloseTo(tfMeanMax, 5);
    expect(c.gap!.values[0]).toBeCloseTo(0, 6);
  });
  it('MF − TF: the left box member first, the right box time first', async () => {
    const c = await settled(
      computer(),
      analytical({ leftTimeFirst: false, rightTimeFirst: true }),
    );
    expect(c.tf!.final.values[0]).toBeCloseTo(mfMeanMax, 5);
    expect(c.mf!.final.values[0]).toBeCloseTo(tfMeanMax, 5);
    expect(c.gap!.values[0]).toBeCloseTo(Math.abs(mfMeanMax - tfMeanMax), 5);
  });
  it('the Analysis readout names and values follow the boxes', () => {
    const s = analytical({ leftTimeFirst: false, rightTimeFirst: false });
    const comp = computer();
    comp.answer(s, [0, 0, 0]);
    const q = comp.questions;
    expect(q.boxNames()).toEqual(['MF', 'MF']);
    expect(q.pickTF).toBeCloseTo(mfMeanMax, 5);
    expect(q.pickMF).toBeCloseTo(mfMeanMax, 5);
    expect(q.pickedText()).toContain('|MF − MF| 0');
    expect(questionInputs(s, T, [0, 0, 0]).leftMemberFirst).toBe(true);
  });
});
