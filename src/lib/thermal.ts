import type { CaseProfile, CpuCooler, GpuConfig, InstalledFan, MountPosition, Slot } from "../types";
import { findGpu } from "../data/gpus";
import { cpuMaxPower, findCpu } from "../data/cpus";
import { findTower, radiatorThickness } from "../data/coolers";
import { getGpuFans, getGpuThickness, verticalGap } from "./components";
import { fanCfm, fanNoise, fanRpm, fanSpec, sumNoise } from "./pressure";
import { DEFAULT_CURVE, curveAt, type Build } from "./build";

// A rough steady-state estimate, not a simulation. Every number below is a
// simple, documented assumption (see docs/DECISIONS.md, "Temperatura"):
//
//   1. Heat in the case = GPU power + CPU power (unless an AIO blows it out)
//      + 40 W for board, memory, drives and fans.
//   2. Air moved by a fan: the maker's airflow, scaled by RPM and reduced by
//      what's in front of it (mesh, glass, filters, a radiator).
//   3. Air temperature rise = heat / (air density × heat capacity × airflow).
//   4. Part temperature = air reaching it + power × thermal resistance of its cooler.
//   5. The CPU cooler's fans follow a fan curve, and so can the case fans. Speed
//      and temperature depend on each other, so steps 2–4 repeat until they settle.

const OTHER_HEAT_W = 40;
const CFM_TO_M3S = 0.000472;
const AIR_J_PER_M3K = 1.2 * 1005;

/** Corrections from the user's own measurements (see calibrate). 1 = none. */
export interface Calibration {
  gpu?: { modelId: string; k: number };
  cpu?: { cpuId: string; cooler: string; k: number };
}

/** Everything the estimate depends on. */
export interface SimInput {
  caseProfile: CaseProfile;
  slots: Slot[];
  fans: InstalledFan[];
  gpu: GpuConfig;
  cooler: CpuCooler;
  build: Build;
  calibration?: Calibration;
}

export interface ThermalResult {
  /** Missing parts needed for the estimate. */
  missing: ("gpu" | "cpu")[];
  intakeCfm: number;
  exhaustCfm: number;
  heatW: number;
  gpuW: number;
  cpuW: number;
  /** Air inside the case, °C. */
  caseAir: number;
  gpu: number;
  cpu: number;
  /** Air reaching each part, and its temperature without the protection limit (used for calibration). */
  gpuInlet: number;
  cpuInlet: number;
  gpuFree: number;
  cpuFree: number;
  cpuTjmax: number;
  /** ± range shown next to each estimate. */
  spread: (t: number) => number;
  score: number;
  /** Case and CPU cooler fans together, dBA. The graphics card's own fans are not included. */
  noise: number;
  /** The fans at the speed they settle at (their own RPM, or the one from the curve). */
  fans: InstalledFan[];
  /** Fan speed from the curve, %. Null when speeds are fixed. */
  curvePct: number | null;
  /** True when the user's own measurement corrects this part's temperature. */
  calibrated: { gpu: boolean; cpu: boolean };
}

/** Share of a fan's free airflow that gets through a panel or filter (1 = nothing in the way). */
function restriction(c: CaseProfile, position: MountPosition): number {
  switch (position) {
    case "front":
      return c.frontPanel === "mesh" ? 0.85 : c.frontPanel === "glass" ? 0.6 : 0.65;
    case "top": {
      const top = c.topPanel ?? (c.fanMounts.top ? "mesh" : "solid");
      return top === "mesh" ? 0.85 : 0.6;
    }
    case "rear":
      return 0.9;
    case "bottom":
      return 0.8;
    case "side":
      return 0.75;
  }
}

/** Fans with more static pressure lose less airflow behind an obstacle. */
function behind(share: number, pressureMm: number): number {
  const help = Math.min(0.6, Math.max(0, (pressureMm - 1.5) / 9));
  return share + (1 - share) * help;
}

/** Name of the cooler, so a measurement is only reused with the same one. */
export function coolerKey(cooler: CpuCooler, build: Build): string {
  return `${cooler.type}${cooler.type === "aio" ? cooler.size : ""}:${build.coolerId ?? "generic"}`;
}

/** CPU cooler thermal resistance at full fan speed, °C per W (better coolers are lower). */
function coolerResistance(cooler: CpuCooler, coolerId: string | undefined): number {
  if (cooler.type === "wraith") return 0.6;
  if (cooler.type === "tower") {
    const model = findTower(coolerId);
    if (!model) return 0.35;
    return model.towers === 2 ? 0.27 : model.fans === 2 ? 0.31 : 0.35;
  }
  const base = cooler.size === 360 ? 0.23 : 0.27;
  return radiatorThickness(coolerId) >= 35 ? base * 0.92 : base;
}

export function estimateThermals(input: SimInput): ThermalResult {
  const { caseProfile: c, build, cooler, gpu: gpuConfig } = input;
  const gpuModel = findGpu(gpuConfig.modelId);
  const cpuModel = findCpu(build.cpuId);
  const missing: ThermalResult["missing"] = [];
  if (!gpuModel) missing.push("gpu");
  if (!cpuModel) missing.push("cpu");

  const gpuW = gpuModel ? (gpuModel.powerW * build.gpuLoad) / 100 : 0;
  const cpuW = cpuModel ? (cpuMaxPower(cpuModel) * build.cpuLoad) / 100 : 0;
  const cpuTjmax = cpuModel?.tjmaxC ?? 95;

  // Corrections from the user's own measurements, only for the same parts.
  const calGpu = input.calibration?.gpu;
  const calCpu = input.calibration?.cpu;
  const gpuK = calGpu && calGpu.modelId === gpuModel?.id ? calGpu.k : 1;
  const cpuK = calCpu && calCpu.cpuId === cpuModel?.id && calCpu.cooler === coolerKey(cooler, build) ? calCpu.k : 1;

  // Larger coolers with more fans keep the card cooler for the same power.
  let gpuResistance = 0.17 - 0.03 * (getGpuFans(gpuConfig) - 2) - 0.0008 * (getGpuThickness(gpuConfig) - 45);
  gpuResistance = Math.min(0.24, Math.max(0.08, gpuResistance));
  if (gpuConfig.vertical) {
    // Fans close to the glass get less air: up to 25 % worse when they touch it.
    gpuResistance *= 1 + 0.25 * Math.min(1, Math.max(0, 1 - verticalGap(c, gpuConfig) / 40));
  }
  gpuResistance *= gpuK;
  const cpuResistance = coolerResistance(cooler, build.coolerId) * cpuK;

  // What doesn't change with fan speed, worked out once per fan.
  const slotById = new Map(input.slots.map((s) => [s.id, s]));
  const placed = input.fans.flatMap((fan) => {
    const slot = slotById.get(fan.slotId);
    if (!slot) return [];
    const spec = fanSpec(fan, build.coolerId);
    let share = behind(restriction(c, slot.position), spec.pressureMm);
    if (fan.radiator) share *= behind(0.7, spec.pressureMm);
    return [{ fan, slot, spec, share }];
  });
  const freshBelow = placed.some((p) => p.fan.direction === "intake" && p.slot.position === "bottom");
  const freshFront = placed.some((p) => p.fan.direction === "intake" && (p.slot.position === "front" || p.slot.position === "side"));
  const radFans = placed.filter((p) => p.fan.radiator);
  const aioExhaust = cooler.type === "aio" && radFans.some((p) => p.fan.direction === "exhaust");
  // Natural convection, and air the graphics card's fans pull in through vents.
  const passive = c.frontPanel === "mesh" ? 20 : 12;

  /** Temperatures for given fan speeds in %: case fans (null = their own RPM) and CPU cooler fans. */
  function solve(pct: number | null, coolerPct: number) {
    let intake = 0;
    let exhaust = 0;
    let radCfm = 0;
    const fans: InstalledFan[] = [];
    for (const p of placed) {
      const rpm = pct === null ? Math.min(p.spec.maxRpm, fanRpm(p.fan)) : Math.round((p.spec.maxRpm * pct) / 100);
      const fan = { ...p.fan, rpm };
      const cfm = fanCfm(fan, build.coolerId) * p.share;
      if (fan.direction === "intake") intake += cfm;
      else exhaust += cfm;
      if (fan.radiator) radCfm += cfm;
      fans.push(fan);
    }
    // Unbalanced fans still push air out through gaps, but less well.
    const flow = Math.min(intake, exhaust) + 0.5 * Math.abs(intake - exhaust) + passive;

    // An AIO exhausting through its radiator takes the CPU heat straight out.
    const heatW = gpuW + (aioExhaust ? 0 : cpuW) + OTHER_HEAT_W;
    const rise = Math.min(40, heatW / (AIR_J_PER_M3K * flow * CFM_TO_M3S));

    // GPU: fresh air from bottom intakes reaches it first, front intakes help.
    const gpuInlet = build.ambient + rise * (freshBelow ? 0.45 : freshFront ? 0.75 : 1);
    const gpuFree = gpuInlet + gpuResistance * gpuW;
    const gpu = Math.min(95, gpuFree);

    // CPU: slower fans make any cooler worse. An AIO's fans are the case fans on its radiator.
    let cpuInlet = build.ambient + rise * 0.85;
    let slowdown = (100 / Math.max(20, coolerPct)) ** 0.35;
    if (cooler.type === "aio") {
      cpuInlet = aioExhaust ? build.ambient + rise : build.ambient;
      const perFan = radCfm / Math.max(1, radFans.length);
      slowdown = Math.min(1.8, Math.max(0.85, (30 / Math.max(3, perFan)) ** 0.35));
    }
    const cpuFree = cpuInlet + cpuResistance * slowdown * cpuW;
    const cpu = Math.min(cpuTjmax, cpuFree);
    return { intake, exhaust, heatW, rise, gpuInlet, gpu, gpuFree, cpuInlet, cpu, cpuFree, fans };
  }

  // Speeds follow the temperatures, which in turn follow the speeds. The CPU
  // cooler always runs on a curve (as motherboards do by default); case fans
  // only when the user picked one, and then they follow the hotter part.
  const onCurve = build.fanMode === "curve";
  const curve = onCurve ? build.curve : DEFAULT_CURVE;
  let pct: number | null = onCurve ? 60 : null;
  let coolerPct = 60;
  let r = solve(pct, coolerPct);
  for (let i = 0; i < 40; i++) {
    const coolerStep = 0.5 * (curveAt(curve, r.cpu) - coolerPct);
    const caseStep: number = pct === null ? 0 : 0.5 * (curveAt(curve, Math.max(r.gpu, r.cpu)) - pct);
    if (Math.abs(coolerStep) < 0.05 && Math.abs(caseStep) < 0.05) break;
    coolerPct += coolerStep;
    if (pct !== null) pct += caseStep;
    r = solve(pct, coolerPct);
  }

  // Score: low air temperature rise, balanced pressure, fresh air for the GPU, parts not too hot.
  let score = 100 - 3 * Math.max(0, r.rise - 3);
  if (r.exhaust === 0) score -= 10;
  if (r.intake < r.exhaust * 0.9) score -= 6; // negative pressure pulls in dust through gaps
  if (!freshBelow && !freshFront) score -= 8;
  if (gpuModel) score -= Math.max(0, r.gpu - 83);
  if (cpuModel && r.cpu >= cpuTjmax) score -= 10; // at its limit: the CPU slows itself down
  score = Math.round(Math.min(100, Math.max(0, score)));

  // Noise: every case fan, plus the CPU cooler's own fans (an AIO's are already counted).
  const levels = placed.map((p, i) => fanNoise(p.spec, fanRpm(r.fans[i])));
  if (cooler.type !== "aio") {
    const model = findTower(build.coolerId);
    const own = { maxRpm: 100, noiseDba: cooler.type === "wraith" ? 36 : (model?.noiseDba ?? 27) };
    levels.push(fanNoise(own, coolerPct));
  }

  return {
    missing,
    intakeCfm: Math.round(r.intake),
    exhaustCfm: Math.round(r.exhaust),
    heatW: Math.round(r.heatW),
    gpuW: Math.round(gpuW),
    cpuW: Math.round(cpuW),
    caseAir: build.ambient + r.rise,
    gpu: r.gpu,
    cpu: r.cpu,
    gpuInlet: r.gpuInlet,
    cpuInlet: r.cpuInlet,
    gpuFree: r.gpuFree,
    cpuFree: r.cpuFree,
    cpuTjmax,
    spread: (t) => Math.round(2 + 0.12 * Math.max(0, t - build.ambient)),
    score,
    noise: sumNoise(levels),
    fans: r.fans,
    curvePct: pct === null ? null : Math.round(pct),
    calibrated: { gpu: gpuK !== 1, cpu: cpuK !== 1 },
  };
}

/**
 * Works out corrections from temperatures the user measured on the same setup.
 * Only the cooler's thermal resistance is corrected, so the result carries over
 * to other cases and fan layouts with the same parts.
 */
export function calibrate(input: SimInput, measured: { gpu?: number; cpu?: number }): Calibration {
  const modelId = input.gpu.modelId;
  const cpuId = input.build.cpuId;
  let gpuK = 1;
  let cpuK = 1;
  const make = (): Calibration => ({
    ...(measured.gpu !== undefined && modelId ? { gpu: { modelId, k: gpuK } } : {}),
    ...(measured.cpu !== undefined && cpuId ? { cpu: { cpuId, cooler: coolerKey(input.cooler, input.build), k: cpuK } } : {}),
  });
  const next = (k: number, real: number, inlet: number, estimate: number) =>
    Math.min(2.5, Math.max(0.4, (k * Math.max(1, real - inlet)) / Math.max(1, estimate - inlet)));
  // Fans react to the corrected temperature, so this takes a few rounds.
  for (let i = 0; i < 25; i++) {
    const r = estimateThermals({ ...input, calibration: make() });
    if (measured.gpu !== undefined && r.gpuW > 0) gpuK = next(gpuK, measured.gpu, r.gpuInlet, r.gpuFree);
    if (measured.cpu !== undefined && r.cpuW > 0) cpuK = next(cpuK, measured.cpu, r.cpuInlet, r.cpuFree);
  }
  return make();
}

export function sanitizeCalibration(raw: unknown): Calibration {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, Record<string, unknown>>;
  const ok = (k: unknown): k is number => typeof k === "number" && k >= 0.4 && k <= 2.5;
  const out: Calibration = {};
  if (typeof r.gpu?.modelId === "string" && ok(r.gpu.k)) out.gpu = { modelId: r.gpu.modelId, k: r.gpu.k };
  if (typeof r.cpu?.cpuId === "string" && typeof r.cpu.cooler === "string" && ok(r.cpu.k)) {
    out.cpu = { cpuId: r.cpu.cpuId, cooler: r.cpu.cooler, k: r.cpu.k };
  }
  return out;
}

export type ScoreLabel = "scoreExcellent" | "scoreGood" | "scoreFair" | "scorePoor";

export function scoreLabel(score: number): ScoreLabel {
  if (score >= 85) return "scoreExcellent";
  if (score >= 70) return "scoreGood";
  if (score >= 50) return "scoreFair";
  return "scorePoor";
}

/** Rule of thumb: (GPU + CPU at full load + 100 W for the rest) × 1.25, rounded up to 50 W. */
export function recommendedPsu(gpuW: number | null, cpuW: number | null): number | null {
  if (gpuW === null || cpuW === null) return null;
  return Math.ceil(((gpuW + cpuW + 100) * 1.25) / 50) * 50;
}
