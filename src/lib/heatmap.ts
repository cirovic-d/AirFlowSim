import { AirflowEngine, type FlowScene } from "./airflow";
import { FAN } from "./layout";
import type { ThermalResult } from "./thermal";

// Air temperature across the side view. The shape comes from the visual airflow
// field (fresh air enters at intakes, picks up heat at the GPU and CPU cooler and
// is carried along); the level is matched to the estimated case air temperature.
// It shows where warm air gathers, it isn't a fluid simulation.

export const HEAT_CELL = 10; // mm

export interface HeatMap {
  cols: number;
  rows: number;
  /** °C per cell, NaN inside solid parts. */
  temps: Float32Array;
  min: number;
  max: number;
}

export function computeHeatMap(scene: FlowScene, result: ThermalResult, ambient: number): HeatMap {
  const engine = new AirflowEngine();
  engine.setScene(scene);
  const { depth, height } = scene.caseProfile.dimensionsMm;
  const cols = Math.ceil(depth / HEAT_CELL);
  const rows = Math.ceil(height / HEAT_CELL);
  const n = cols * rows;
  const solid = new Uint8Array(n);
  const fresh = new Float32Array(n).fill(NaN); // fixed value at intakes
  const source = new Float32Array(n);
  const u = new Float32Array(n);
  const v = new Float32Array(n);

  const g = engine.gpuRect;
  const z = engine.cpuHeatZone;
  const totalW = Math.max(1, result.heatW);
  const gpuShare = result.gpuW / totalW;
  const cpuShare = z ? result.cpuW / totalW : 0;
  const inRect = (r: { x: number; y: number; w: number; h: number }, x: number, y: number) => x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const x = (c + 0.5) * HEAT_CELL;
      const y = (r + 0.5) * HEAT_CELL;
      const inGpu = g !== null && inRect(g, x, y);
      // The card isn't solid here: air passes through its fins, upward.
      if (!inGpu && engine.hitsObstacle(x, y)) {
        solid[i] = 1;
        continue;
      }
      [u[i], v[i]] = inGpu ? [0, -1] : engine.velocity(x, y);
      if (inGpu) source[i] += gpuShare / ((g.w * g.h) / HEAT_CELL ** 2);
      if (z && inRect(z, x, y)) source[i] += cpuShare / ((z.w * z.h) / HEAT_CELL ** 2);
      source[i] += 0.04 / n; // board, memory and drives, spread out
    }
  }
  for (const f of engine.intakes) {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = (c + 0.5) * HEAT_CELL;
        const y = (r + 0.5) * HEAT_CELL;
        const along = Math.abs((x - f.x) * f.dx + (y - f.y) * f.dy);
        const across = Math.abs((x - f.x) * f.dy) + Math.abs((y - f.y) * f.dx);
        const hit = f.face ? Math.hypot(x - f.x, y - f.y) < 45 : along < 14 && across < FAN / 2 - 4;
        if (hit) fresh[r * cols + c] = f.heat;
      }
    }
  }

  // Steady state: every cell is the average of what flows into it, plus its own heat.
  const MIX = 0.4; // turbulence spreads heat to every neighbour
  const LEAK = 0.004; // and a little escapes through the panels
  const heat = new Float32Array(n);
  const neighbours: [number, number][] = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ];
  for (let pass = 0; pass < 260; pass++) {
    for (let k = 0; k < n; k++) {
      // Alternate directions so heat spreads evenly.
      const i = pass % 2 ? n - 1 - k : k;
      if (solid[i]) continue;
      if (!Number.isNaN(fresh[i])) {
        heat[i] = 0;
        continue;
      }
      const c = i % cols;
      const r = (i - c) / cols;
      let weight = LEAK;
      let sum = source[i];
      for (const [dc, dr] of neighbours) {
        const nc = c + dc;
        const nr = r + dr;
        if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
        const j = nr * cols + nc;
        if (solid[j]) continue;
        // Air flowing from that neighbour toward this cell carries its heat along.
        const w = MIX + Math.max(0, -(u[j] * dc + v[j] * dr));
        weight += w;
        sum += w * heat[j];
      }
      heat[i] = sum / weight;
    }
  }

  // Match the average to the estimated case air. Air can't get hotter than the
  // parts that heat it, so high values level off below that limit.
  const rise = result.caseAir - ambient;
  const limit = Math.max(rise * 1.5, Math.max(result.gpu, result.cpu) - ambient - 5);
  const level = (h: number, scale: number) => limit * (1 - Math.exp((-h * scale) / limit));
  const open = [...heat.keys()].filter((i) => !solid[i]);
  let lo = 0;
  let hi = 1e6;
  for (let i = 0; i < 50; i++) {
    const mid = Math.sqrt(Math.max(1e-6, lo) * hi);
    const mean = open.reduce((sum, k) => sum + level(heat[k], mid), 0) / Math.max(1, open.length);
    if (mean < rise) lo = mid;
    else hi = mid;
  }

  const temps = new Float32Array(n).fill(NaN);
  let max = ambient;
  for (const i of open) {
    const warm = Number.isNaN(fresh[i]) ? 0 : fresh[i] * rise; // air already warmed by a radiator
    temps[i] = ambient + level(heat[i], hi) + warm;
    max = Math.max(max, temps[i]);
  }
  return { cols, rows, temps, min: ambient, max };
}

/** Cool blue → teal → yellow → red. */
const STOPS: [number, number, number][] = [
  [43, 92, 214],
  [38, 172, 196],
  [120, 206, 120],
  [245, 210, 80],
  [242, 128, 52],
  [214, 48, 49],
];

export function heatColor(t: number): [number, number, number] {
  const x = Math.min(0.9999, Math.max(0, t)) * (STOPS.length - 1);
  const i = Math.floor(x);
  const k = x - i;
  const [a, b] = [STOPS[i], STOPS[i + 1]];
  return [0, 1, 2].map((c) => Math.round(a[c] + (b[c] - a[c]) * k)) as [number, number, number];
}

export const HEAT_GRADIENT = `linear-gradient(to right, ${STOPS.map((c) => `rgb(${c.join(",")})`).join(", ")})`;
