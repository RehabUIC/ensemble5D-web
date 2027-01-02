// main.ts — where the app starts (like Start() in Unity): load the data, check where the statistics can run
// (the GPU, or the CPU's threads), then start the viewer.
import './style.css';
import { startApp } from './app/app';
import { createStatsBackend, type Wanted } from './backend/statsBackend';
import { loadEnsemble } from './data/loadEnsemble';
import { h } from './ui/dom';

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('index.html has no <div id="app">');

const query = new URLSearchParams(location.search);
const datasetId = query.get('data') ?? 'lungs'; // the lungs data set opens by default
// ?compute=threads or main: do not use the GPU (or the threads); ?compute=gpu: a software renderer counts as a GPU
const asked = query.get('compute') ?? '';
const wanted: Wanted = asked === 'gpu' || asked === 'threads' || asked === 'main' ? asked : 'auto';
const fill = h('div');
const status = h('div', {}, `Loading ${datasetId} …`);
const loading = h(
  'div',
  { class: 'loading' },
  h(
    'div',
    { class: 'box' },
    h('h2', { style: 'color:var(--accent)' }, 'Ensemble 5D'),
    status,
    h('div', { class: 'bar' }, fill),
  ),
);
app.append(loading);

loadEnsemble(datasetId, (f) => (fill.style.width = `${Math.round(f * 100)}%`))
  .then(async (ens) => {
    status.textContent = 'Checking the GPU …';
    const stats = await createStatsBackend(ens, wanted);
    loading.remove();
    startApp(app, ens, datasetId, stats);
  })
  .catch((err: unknown) => {
    status.textContent = `Could not start: ${err instanceof Error ? err.message : String(err)}`;
    status.style.color = '#ff7a59';
  });
