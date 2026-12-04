// main.ts — where the app starts (like Start() in Unity).
// It builds the page (a title bar and the 3D view) and puts a test box in the view.
import './style.css';
import { createViewer } from './render/viewer';
import { createLights, createTestBox } from './render/testBox';

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('index.html has no <div id="app">');

app.innerHTML = `
  <header class="topbar">
    <h1>Ensemble 5D — hello Myself Too</h1>
    <p>Drag to turn · wheel to zoom · right-drag to move</p>
  </header>
  <div id="view" class="view"></div>
`;

const viewContainer = document.querySelector<HTMLDivElement>('#view');
if (!viewContainer) throw new Error('the page has no #view');

const viewer = createViewer(viewContainer);
viewer.scene.add(createTestBox(), ...createLights());
