# Ensemble 5D — web

A web viewer for 5D ensembles (run × time × z × y × x): the volumes, the Over Runs / Over Time
statistics, and the gap between **time-first** and **member-first** answers.
It is the web version of the HeadCAVE 5D viewer (Unity), rebuilt cleanly, one step at a time.

**Live site:** https://rehabuic.github.io/ensemble5D-web/

## Run it

### In GitHub Codespaces (nothing to install)

1. On this repo's page: **Code → Codespaces → Create codespace on main**.
2. Wait until the terminal at the bottom says the install is done.
3. In that terminal type `npm run dev` and press Enter. The page opens in a new tab.
4. Edit a file and save: the page updates at once.

### On your own PC

Install [Node.js](https://nodejs.org) (LTS), then:

```
npm install
npm run dev
```

## Commands

| Command          | What it does                                         |
| ---------------- | ---------------------------------------------------- |
| `npm run dev`    | Runs the site locally and reloads it on every save   |
| `npm run build`  | Checks the types and makes the final site in `dist/` |
| `npm run lint`   | Looks for likely bugs                                |
| `npm run format` | Tidies the code style                                |
| `npm test`       | Runs the tests                                       |

## How the code is organised

| Folder               | Its job                                    |
| -------------------- | ------------------------------------------ |
| `src/data/`          | Loading a dataset                          |
| `src/stats/`         | The statistics (pure maths, tested)        |
| `src/render/`        | The 3D view (three.js)                     |
| `src/ui/`            | Controls and the core table                |
| `src/app/`           | Wires the parts together                   |
| `.github/workflows/` | Publishes the site on every push to `main` |

### How a change flows

1. A control changes the **state** (`src/app/state.ts`, held in a small store).
2. `src/app/compute.ts` recomputes only what that change touches (results are cached).
3. The volumes, cards and core tables redraw from the new results, at most once per frame.

### The data sets

- `ball_speed`: a ball moving through a box; each run a different speed.
- `lungs`: one breath per run as a 4D CT (each voxel holds the tissue there; the lungs move, their tissue keeps its
  value), made by `scripts/make_lungs.py` (synthetic). The runs are
  built so every pair of over-runs / over-time statistics shows its effect: a timing law (p = breathing rate), deep and
  shallow breaths, an obstructive group, a late start, a hiccup, a collapsed patch, a scanner offset, CT noise.

### Adding a dataset

1. Convert it: `python scripts/convert_dataset.py <folder with meta.json + ensemble.raw> public/data/<name>`.
2. Add it to `DATASETS` in `src/data/loadEnsemble.ts`.
3. Open the site with `?data=<name>`.

## Publishing

Every push to `main` builds the site and publishes it to GitHub Pages
(see `.github/workflows/deploy.yml`). The repo's **Settings → Pages → Source** must be set to **GitHub Actions**.
