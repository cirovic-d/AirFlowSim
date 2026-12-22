# PC Airflow Simulator

Lightweight Windows app for visualizing airflow inside PC cases: pick a case, configure fans, CPU cooler and GPU, and watch the air move.

This is a visual simulation, not a CFD calculation, and it never controls real fans.

## Status

All 11 phases of the v1.0 spec are implemented, plus 3D, temperature and noise estimates, build checks, comparison and sharing.

## Download

Get the latest version from **[Releases](https://github.com/cirovic-d/AirFlowSim/releases/latest)**:

- `PC-Airflow-Simulator_x.y.z_x64-setup.exe` – installer (Start Menu shortcut, optional desktop shortcut, uninstaller). Installed copies update themselves.
- `PC-Airflow-Simulator_x.y.z_portable.exe` – portable, no installation. Keeps its data in an `AirflowSimData` folder next to the .exe.

Windows may show a SmartScreen warning because the app isn't code-signed: click **More info → Run anyway**.

## Releasing

Bump the version in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, then push to `main`. If that version has no release yet, GitHub Actions builds, signs and publishes it.

## Development

Requires Node 22+ and Rust.

```bash
npm install
npm run dev          # UI in the browser
npm run tauri dev    # desktop app
npm run tauri build  # installer
npm test             # data and estimate checks (also run in CI)
```

## Supported cases

Case profiles live in `src/data/cases/` as JSON files with sources. Add a new case by adding a new JSON file.

- Antec C3 ARGB, NX260, NX410
- be quiet! Pure Base 500DX
- Cooler Master MasterBox Q300L, MasterBox TD500 Mesh
- Corsair 3000D Airflow, 4000D Airflow, 5000D Airflow
- DeepCool CC560, CH370, Matrexx 55 Mesh
- Fractal Design Meshify 2, North, Pop Air, Torrent
- GAMDIAS AURA GC1, GC5, GC6, GC7
- GameMax Forge MB
- Lian Li Lancool 207, Lancool 216, O11 Dynamic EVO, O11 Vision
- Montech Air 100 ARGB, Air 903 Base, Air 903 Max, X3 Mesh
- MSI MAG Forge 100R, MAG Forge M100R
- NZXT H5 Flow (2024), H6 Flow, H7 Flow (2024), H9 Flow (2025), H710, S340 Elite
- Phanteks Eclipse G360A, XT Pro Ultra
- Thermaltake Versa H18
- Zalman i3 Neo, S2

140/160/180 mm fans are drawn in 120 mm slots (the slot count is kept).

You can also describe your own case in the app (**+ Custom case** under the case list): dimensions, fan and radiator mounts, GPU/CPU clearance. Custom cases are saved with your configurations.

## Parts database

All data files are in `src/data/`, and every entry has a source.

- **Graphics cards** (`gpus.json`): 243 cards, AMD RX 5000–9000, NVIDIA RTX 3000–5000 and Intel Arc. Length, fan count, thickness, reference power. 211 of them have thickness taken from the slot count (1 slot ≈ 20 mm).
- **Processors** (`cpus.json`): 41 AMD and Intel models. Full-load power is TDP × 1.35 for AMD (PPT rule) and maximum turbo power for Intel.
- **Fans** (`fans.json`): 23 models of 120 mm with airflow, static pressure, noise and max RPM.
- **CPU coolers** (`coolers.json`): 15 air coolers with real heights and 5 AIO lines with radiator thickness.

Part of the graphics card and cooler data comes from [BuildCores OpenDB](https://github.com/buildcores/buildcores-open-db), licensed under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/), changed to fit this app's format. That data stays under the same license: attribution, non-commercial use, share alike.

## Build and build check

The **Build** tab picks the motherboard size (Mini-ITX to XL-ATX), memory height and the power supply. The graphics card can be mounted vertically. The **Case** tab checks graphics card length, vertical mount, board size, cooler height, memory under the cooler, radiator thickness at the top, power supply length and wattage (recommended = (GPU + CPU max power + 100 W) × 1.25, rounded up to 50 W). When the maker doesn't publish a limit, the check says "Check" instead of guessing.

## Airflow score, temperatures and noise

Pick a CPU and a graphics card, their load and the room temperature. The bottom bar shows an airflow score (0–100), approximate temperatures of the case air, GPU and CPU, each with a ± range, and the noise of the case and CPU cooler fans (graphics card fans are not included). It's a simple heat balance, not a fluid simulation; the formulas are in `docs/DECISIONS.md`.

- **Fan speed** is fixed per fan or follows a 4-point curve, like in a BIOS. It is simulated: the app never reads or controls real fans.
- **Heat map** (2D) shows where warm air gathers.
- **My measurements** (Build tab): enter the temperatures of your real PC and the estimate is corrected for those parts, in every case.

## Suggest, compare, share

- **Suggest layout** tries the sensible fan layouts for the case and lists the best one per number of fans (coolest, or quiet and balanced).
- **Compare** shows two builds side by side, or ranks every case for the current parts.
- **Parts & share** lists the parts with total power, copies them as text, makes a picture, or gives a link/code of the build. Links open the browser version, for people it's shared with. Codes can be pasted in **Saved Configurations → Open link or code**.

## 3D view

A rotatable model built from the case's dimensions, fan slots and panel materials, with detailed parts, shadows, fan lighting and airflow through the real openings. It's a general model without brand logos. **Settings → 3D quality → Low** turns off shadows for weaker graphics. Colors, memory and lighting are set in the Build tab.

## Shortcuts

Ctrl+Z / Ctrl+Y undo and redo, Ctrl+S save, Space pause, V 2D/3D, H heat map, P snapshot, 1–5 panel tabs, ? the full list.
