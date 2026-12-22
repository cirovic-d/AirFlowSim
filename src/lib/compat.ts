import type { CaseProfile, CpuCooler, GpuConfig, InstalledFan } from "../types";
import { findGpu } from "../data/gpus";
import { cpuMaxPower, findCpu } from "../data/cpus";
import { findTower, radiatorThickness } from "../data/coolers";
import { getGpuFit, getGpuLength, getGpuThickness, verticalGap } from "./components";
import { BOARD_SIZES, boardFit, type Build, type Fit } from "./build";
import { fanSpec } from "./pressure";
import { recommendedPsu } from "./thermal";

export interface Check {
  id: "gpu" | "gpuRad" | "vertical" | "board" | "cooler" | "ram" | "topRad" | "psuLength" | "psuWatts";
  fit: Fit;
  /** What was compared, e.g. "330 / 360 mm". */
  detail: string;
  noteKey?:
    | "byStandard"
    | "eatxWidth"
    | "notSpecified"
    | "notPublished"
    | "pickParts"
    | "gpuRadNote"
    | "gpuRadTight"
    | "verticalOk"
    | "verticalBracket"
    | "verticalUnknown"
    | "verticalSlots"
    | "verticalClose"
    | "ramNote"
    | "topRadNote";
}

/** Every build check that applies to this setup. "unknown" = check it yourself, no published figure settles it. */
export function buildChecks(c: CaseProfile, gpu: GpuConfig, cooler: CpuCooler, build: Build, fans: InstalledFan[]): Check[] {
  const checks: Check[] = [];
  const length = getGpuLength(gpu);
  const gpuMax = c.clearanceMm.gpuMaxLength;
  const radThick = radiatorThickness(build.coolerId);

  checks.push({ id: "gpu", fit: getGpuFit(c, gpu), detail: `${length ?? "?"} / ${gpuMax} mm` });

  // A front radiator takes its thickness from the space for the card.
  if (cooler.type === "aio" && cooler.position === "front" && length !== null && length <= gpuMax) {
    const left = gpuMax - radThick;
    checks.push({
      id: "gpuRad",
      fit: length <= left ? "compatible" : "unknown",
      detail: `${length} / ≈ ${left} mm`,
      noteKey: length <= left ? "gpuRadNote" : "gpuRadTight",
    });
  }

  if (gpu.vertical) {
    const slots = Math.ceil((getGpuThickness(gpu) - 4) / 20);
    const gap = verticalGap(c, gpu);
    const detail = `≈ ${Math.max(0, gap)} mm`;
    if (gap < 5) checks.push({ id: "vertical", fit: "incompatible", detail, noteKey: "verticalClose" });
    else if (c.verticalSlots === undefined) checks.push({ id: "vertical", fit: "unknown", detail, noteKey: "verticalUnknown" });
    else if (c.verticalSlots === 0) checks.push({ id: "vertical", fit: "unknown", detail, noteKey: "verticalBracket" });
    else if (slots > c.verticalSlots) checks.push({ id: "vertical", fit: "unknown", detail, noteKey: "verticalSlots" });
    else checks.push({ id: "vertical", fit: "compatible", detail, noteKey: "verticalOk" });
  }

  const board = boardFit(c, build.board);
  const size = BOARD_SIZES[build.board];
  const eatx = c.motherboards?.eatxMaxWidth;
  checks.push({
    id: "board",
    fit: board.fit,
    detail: `${build.board} ${size.h} × ${size.w} mm` + (board.noteKey === "eatxWidth" && eatx ? ` (max ${eatx} mm)` : ""),
    noteKey: board.noteKey,
  });

  if (cooler.type === "tower") {
    const max = c.clearanceMm.cpuCoolerMaxHeight;
    checks.push({ id: "cooler", fit: build.towerHeight <= max ? "compatible" : "incompatible", detail: `${build.towerHeight} / ${max} mm` });
    // Two fin stacks or two fans reach over the memory slots.
    const model = findTower(build.coolerId);
    if (model && (model.towers === 2 || model.fans === 2)) {
      checks.push({ id: "ram", fit: build.ramHeight <= 32 ? "compatible" : "unknown", detail: `RAM ${build.ramHeight} mm`, noteKey: build.ramHeight <= 32 ? undefined : "ramNote" });
    }
  }

  // Top radiator + fans hang over the board's top edge. Makers rarely publish that space.
  if (cooler.type === "aio" && cooler.position === "top") {
    const radFan = fans.find((f) => f.radiator);
    const stack = radThick + (radFan ? fanSpec(radFan, build.coolerId).thickMm : 25);
    checks.push({ id: "topRad", fit: "unknown", detail: `${stack} mm`, noteKey: "topRadNote" });
  }

  const psuMax = c.clearanceMm.psuMaxLength;
  checks.push(
    psuMax
      ? { id: "psuLength", fit: build.psuLength <= psuMax ? "compatible" : "incompatible", detail: `${build.psuLength} / ${psuMax} mm` }
      : { id: "psuLength", fit: "unknown", detail: `${build.psuLength} mm`, noteKey: "notPublished" },
  );

  const gpuModel = findGpu(gpu.modelId);
  const cpuModel = findCpu(build.cpuId);
  const need = recommendedPsu(gpuModel?.powerW ?? null, cpuModel ? cpuMaxPower(cpuModel) : null);
  checks.push(
    need
      ? { id: "psuWatts", fit: build.psuWatts >= need ? "compatible" : "incompatible", detail: `${build.psuWatts} / ≥ ${need} W` }
      : { id: "psuWatts", fit: "unknown", detail: `${build.psuWatts} W`, noteKey: "pickParts" },
  );

  return checks;
}

export function countProblems(checks: Check[]) {
  return checks.filter((c) => c.fit === "incompatible").length;
}
