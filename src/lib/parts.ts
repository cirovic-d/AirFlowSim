import type { CaseProfile } from "../types";
import { findCpu, cpuMaxPower } from "../data/cpus";
import { findGpu, gpuName } from "../data/gpus";
import { findCooler } from "../data/coolers";
import { findFan } from "../data/fans";
import type { Setup } from "./configs";
import { getGpuLength } from "./components";
import { recommendedPsu, scoreLabel, type ThermalResult } from "./thermal";
import type { TKey } from "./i18n";

export interface PartRow {
  label: TKey;
  value: string;
  /** Power at full load, W. */
  watts?: number;
}

/** Everything in the build, one row per part. */
export function partsList(setup: Setup, c: CaseProfile, t: (key: TKey) => string): PartRow[] {
  const { build, gpu, cooler, fans, looks } = setup;
  const cpu = findCpu(build.cpuId);
  const card = findGpu(gpu.modelId);
  const coolerModel = findCooler(build.coolerId);
  const coolerType = cooler.type === "aio" ? `${t("aio")} ${cooler.size} mm` : cooler.type === "tower" ? `${t("towerCooler")} ${build.towerHeight} mm` : t("wraith");

  const rows: PartRow[] = [
    { label: "partCase", value: c.name },
    { label: "processor", value: cpu?.name ?? t("noCpu"), watts: cpu && cpuMaxPower(cpu) },
    { label: "cpuCooling", value: coolerModel ? `${coolerModel.name}${cooler.type === "aio" ? ` ${cooler.size}` : ""}` : coolerType },
    { label: "gpuTitle", value: (card ? gpuName(card) : `${getGpuLength(gpu) ?? "?"} mm`) + (gpu.vertical ? ` (${t("verticalShort")})` : ""), watts: card?.powerW },
    { label: "motherboard", value: build.board },
    { label: "memory", value: `${looks.ramCount}× · ${build.ramHeight} mm` },
    { label: "powerSupply", value: `${build.psuWatts} W · ${build.psuLength} mm` },
  ];

  // Same fans on one row: "3× Arctic P12 (front, intake)"
  const groups = new Map<string, number>();
  for (const f of fans) {
    const position = f.slotId.split("-")[0] as TKey;
    const name = findFan(f.modelId)?.name ?? (f.radiator ? t("radiatorFan") : t("genericFan"));
    const key = `${name} (${t(position)}, ${t(f.direction)})`;
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  for (const [name, n] of groups) rows.push({ label: "fans", value: `${n}× ${name}` });
  return rows;
}

/** Power at full load of everything with a known figure, plus 50 W for board, memory, drives and fans. */
export function totalPower(rows: PartRow[]) {
  return rows.reduce((sum, r) => sum + (r.watts ?? 0), 50);
}

export function partsText(rows: PartRow[], result: ThermalResult, t: (key: TKey) => string): string {
  const lines = rows.map((r) => `${t(r.label)}: ${r.value}${r.watts ? ` [${r.watts} W]` : ""}`);
  lines.push("", `${t("totalPower")}: ≈ ${totalPower(rows)} W`);
  const gpuW = rows.find((r) => r.label === "gpuTitle")?.watts;
  const cpuW = rows.find((r) => r.label === "processor")?.watts;
  const psu = recommendedPsu(gpuW ?? null, cpuW ?? null);
  if (psu) lines.push(`${t("recommendedPsu")}: ${psu} W`);
  if (result.missing.length === 0) {
    lines.push(
      `${t("airflowScore")}: ${result.score}/100 (${t(scoreLabel(result.score))})`,
      `GPU ≈ ${Math.round(result.gpu)} °C, CPU ≈ ${Math.round(result.cpu)} °C, ${t("caseAir")} ≈ ${Math.round(result.caseAir)} °C`,
    );
  }
  lines.push(`${t("noise")}: ≈ ${Math.round(result.noise)} dBA`, "", "PC Airflow Simulator");
  return lines.join("\n");
}
