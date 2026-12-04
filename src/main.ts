// main.ts — where the app starts (like Start() in Unity).
// For now it only puts a title on the page; later steps start the 3D view from here.
import './style.css';

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('index.html has no <div id="app">');

app.innerHTML = `
  <h1>Ensemble 5D — hello Myself Too</h1>
  <p>The project skeleton works. The 3D view comes in the next step.</p>
`;
