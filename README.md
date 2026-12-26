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
- `lungs`: one patient scanned on the 1st of each month (runs m01–m10, p = month), each scan a CT of one breath,
  made by `scripts/make_lungs.py` (synthetic). Each voxel holds the tissue there; the lungs move, their tissue keeps its
  value. The left lung is sick: a tumour grows in its lower lobe, the lung shrinks and moves less, a little more every
  month; the right lung stays healthy. Visits differ too (a deep breath, a shallow one, a held breath, a hiccup), so
  every pair of over-runs / over-time statistics shows its effect.
- `chest`: the same patient and breaths, but the whole chest as a CT shows it (skin, fat, muscle, spine, ribs, sternum,
  shoulder blades, lungs, heart, great vessels, liver, stomach, spleen, the couch), made by `scripts/make_chest.py`.
  Values are CT numbers, v = (HU + 1000) / 2000: air 0, lung ≈ 0.06–0.10, fat 0.45, muscle 0.52, contrast-filled
  heart and arteries ≈ 0.60, bone 0.62–0.95. A value window of about 0.02 … 0.2 keeps only the lungs. The left lung
  shrinks, moves less and its tumour grows; fluid gathers at the bottom of the left chest, more every month.
- `lung119`: a real patient's breathing chest CT, 9 scan dates (runs, p = days since the first) × 10 breathing phases,
  from the Unity project's `StreamingAssets/lung119` at full resolution (128 × 68 × 76, 3.9 mm voxels; the scanner
  couch cut off), stored as bytes. Values: v = (HU + 1000) / 1400 (air 0, lung ≈ 0.04–0.43, soft tissue 0.7–0.78,
  bone up to 1). It opens as in Unity: the lung window (−950 … −400 HU) and the runs aligned on the bone
  (Settings → Alignment, `src/stats/align.ts`, a port of Unity's `EnsembleAlign.cs`).
- `multibreath_p114`: a real lung-cancer patient's chest CT (P114 of TCIA 4D-Lung, a tumour in the right lower lung) over 5 consecutive breaths (runs) ×
  10 breathing phases, from the Paul Scherrer Institute's multi-breath 4DCT (https://zenodo.org/records/10105598,
  CC BY 4.0). Brought to Lung 119's layout and scale (3.9 mm voxels, v = (HU + 1000) / 1400) by
  `scripts/make_multibreath.py`, which also does the other five patients (P107, P112, P113, P115, P117); opens in the lung window.
- `scalarflow`: 10 real smoke plumes (ScalarFlow, Eckert, Um & Thuerey, SIGGRAPH Asia 2019): the same experiment
  repeated, each plume filmed by 5 cameras and reconstructed in 3D. Run = one plume, time = every 5th of 150 frames
  (30 steps), 50 × 89 × 50 voxels (half the original 100 × 178 × 100), y up. Values are smoke density, 1 = the densest
  0.1 %; the velocity is the reconstruction's own. Made by `scripts/make_scalarflow.py` (downloads the plumes from
  https://mediatum.ub.tum.de/1521788, about 4.7 GB each; licence CC BY-NC-SA 4.0).

### Adding a dataset

1. Convert it: `python scripts/convert_dataset.py <folder with meta.json + ensemble.raw> public/data/<name>`.
2. Add it to `DATASETS` in `src/data/loadEnsemble.ts`.
3. Open the site with `?data=<name>`.

## Publishing

Every push to `main` builds the site and publishes it to GitHub Pages
(see `.github/workflows/deploy.yml`). The repo's **Settings → Pages → Source** must be set to **GitHub Actions**.
