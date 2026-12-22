import type { FanModel, InstalledFan } from "../types";
import { findFan } from "../data/fans";
import { findAio } from "../data/coolers";

export type PressureKind = "positive" | "negative" | "neutral";

// Simulated fan speed. Visual only: the app never reads or controls real fans.
export const DEFAULT_RPM = 1200;
export const MIN_RPM = 400;
export const MAX_RPM = 2000;
export const RPM_STEP = 100;

type FanSpec = Pick<FanModel, "maxRpm" | "cfm" | "pressureMm" | "noiseDba" | "thickMm">;

/** A typical 120 mm fan, for fans without a model (factory fans rarely have published specs). */
export const GENERIC_FAN: FanSpec = { maxRpm: MAX_RPM, cfm: 66, pressureMm: 1.8, noiseDba: 30, thickMm: 25 };

/**
 * Figures at full speed. Radiator fans without their own model use the ones
 * that come with the AIO.
 */
export function fanSpec(fan: InstalledFan, coolerId?: string): FanSpec {
  const model = findFan(fan.modelId);
  if (model) return model;
  const aio = fan.radiator ? findAio(coolerId) : undefined;
  if (aio) return { ...GENERIC_FAN, maxRpm: aio.maxRpm, cfm: aio.cfm ?? GENERIC_FAN.cfm, noiseDba: aio.noiseDba ?? GENERIC_FAN.noiseDba };
  return GENERIC_FAN;
}

export function fanRpm(fan: InstalledFan): number {
  return fan.rpm ?? DEFAULT_RPM;
}

/** Free airflow at the fan's current speed (airflow grows linearly with RPM). */
export function fanCfm(fan: InstalledFan, coolerId?: string): number {
  const spec = fanSpec(fan, coolerId);
  return (spec.cfm * fanRpm(fan)) / spec.maxRpm;
}

/** Relative airflow of a fan: 1 = a typical fan at DEFAULT_RPM. */
export function fanStrength(fan: InstalledFan, coolerId?: string): number {
  return fanCfm(fan, coolerId) / ((GENERIC_FAN.cfm * DEFAULT_RPM) / GENERIC_FAN.maxRpm);
}

/** Noise at the current speed. Fan law: about 55 dB per tenfold change of speed. */
export function fanNoise(spec: { maxRpm: number; noiseDba: number }, rpm: number): number {
  return Math.max(0, spec.noiseDba + 55 * Math.log10(Math.max(1, rpm) / spec.maxRpm));
}

/** Adds up noise levels (two equal sources = +3 dB). */
export function sumNoise(levels: number[]): number {
  const energy = levels.reduce((sum, l) => sum + (l > 0 ? 10 ** (l / 10) : 0), 0);
  return energy > 0 ? 10 * Math.log10(energy) : 0;
}

export interface FanStats {
  intake: number;
  exhaust: number;
  total: number;
  pressure: PressureKind;
}

/**
 * Approximate estimate: compares the free airflow of intake and exhaust fans
 * at their current speed. Panels and filters are not taken into account.
 */
export function getFanStats(fans: InstalledFan[], coolerId?: string): FanStats {
  let intake = 0;
  let intakeFlow = 0;
  let exhaustFlow = 0;
  for (const f of fans) {
    if (f.direction === "intake") {
      intake++;
      intakeFlow += fanStrength(f, coolerId);
    } else exhaustFlow += fanStrength(f, coolerId);
  }

  // Within 10% of each other counts as neutral.
  let pressure: PressureKind = "neutral";
  const diff = intakeFlow - exhaustFlow;
  const margin = 0.1 * Math.max(intakeFlow, exhaustFlow);
  if (diff > margin) pressure = "positive";
  if (diff < -margin) pressure = "negative";

  return { intake, exhaust: fans.length - intake, total: fans.length, pressure };
}

export function clampRpm(value: number, max = MAX_RPM): number {
  const stepped = Math.round(value / RPM_STEP) * RPM_STEP;
  return Math.min(max, Math.max(MIN_RPM, stepped));
}
