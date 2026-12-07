// main.ts — where the app starts (like Start() in Unity): load the data, then start the viewer.
import './style.css';
import { startApp } from './app/app';
import { loadEnsemble } from './data/loadEnsemble';
import { h } from './ui/dom';

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('index.html has no <div id="app">');

const datasetId = new URLSearchParams(location.search).get('data') ?? 'lungs'; // the lungs data set opens by default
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
  .then((ens) => {
    loading.remove();
    startApp(app, ens, datasetId);
  })
  .catch((err: unknown) => {
    status.textContent = `Could not load the data: ${err instanceof Error ? err.message : String(err)}`;
    status.style.color = '#ff7a59';
  });
