import type { CaseProfile, CpuCooler, FanDirection, InstalledFan, MountPosition, Slot } from "../types";
import { allCases } from "../data/cases";
import { AIO_SIZES, getAioPositions, mountAio } from "./components";
import { buildChecks, countProblems } from "./compat";
import type { Setup } from "./configs";
import { getFactoryFans, getSlots } from "./layout";
import { fanRpm } from "./pressure";
import { estimateThermals, type Calibration, type ThermalResult } from "./thermal";

export type Goal = "cool" | "quiet";

export interface Suggestion {
  fans: InstalledFan[];
  /** Case fans without the radiator's own. */
  count: number;
  result: ThermalResult;
}

const DIRECTION: Record<MountPosition, FanDirection> = {
  front: "intake",
  side: "intake",
  bottom: "intake",
  top: "exhaust",
  rear: "exhaust",
};

/** Higher is better. Cool: score and temperatures. Quiet: also counts noise heavily. */
function value(r: ThermalResult, count: number, goal: Goal): number {
  const heat = r.score - 0.5 * (r.gpu + r.cpu);
  return goal === "cool" ? heat - 0.4 * count : heat - 1.5 * r.noise - 0.4 * count;
}

/**
 * Tries every sensible fan layout (front, side and bottom in; top and rear out)
 * and returns the best one for each number of fans, up to `maxFans`. Radiator
 * fans stay where they are. New fans use the model most fans already have.
 */
export function suggestLayouts(setup: Setup, c: CaseProfile, goal: Goal, maxFans: number, calibration?: Calibration): Suggestion[] {
  const slots = getSlots(c);
  const radiator = setup.fans.filter((f) => f.radiator);
  const taken = new Set(radiator.map((f) => f.slotId));
  const free = new Map<MountPosition, Slot[]>();
  for (const s of slots) if (!taken.has(s.id)) free.set(s.position, [...(free.get(s.position) ?? []), s]);

  const own = setup.fans.filter((f) => !f.radiator);
  const modelId = mostCommon(own.map((f) => f.modelId));
  const rpm = own.length ? Math.round(own.reduce((sum, f) => sum + fanRpm(f), 0) / own.length / 100) * 100 : 1200;
  // With a fan curve the curve sets the speed; otherwise the quiet goal may also slow the fans down.
  const speeds = setup.build.fanMode === "curve" || goal === "cool" ? [rpm] : [...new Set([600, 800, 1000, 1200, rpm])];

  let layouts: { slot: Slot }[][] = [[]];
  for (const list of free.values()) {
    layouts = layouts.flatMap((layout) =>
      Array.from({ length: list.length + 1 }, (_, n) => [...layout, ...list.slice(0, n).map((slot) => ({ slot }))]),
    );
  }

  const best = new Map<number, Suggestion & { value: number }>();
  for (const layout of layouts) {
    if (layout.length === 0 || layout.length > maxFans) continue;
    for (const speed of speeds) {
      const fans: InstalledFan[] = [
        ...radiator,
        ...layout.map(({ slot }) => ({ slotId: slot.id, direction: DIRECTION[slot.position], rpm: speed, ...(modelId ? { modelId } : {}) })),
      ];
      const result = estimateThermals({ ...setup, caseProfile: c, slots, fans, calibration });
      const v = value(result, layout.length, goal);
      const known = best.get(layout.length);
      if (!known || v > known.value) best.set(layout.length, { fans, count: layout.length, result, value: v });
    }
  }
  return [...best.values()].sort((a, b) => b.value - a.value);
}

function mostCommon(ids: (string | undefined)[]): string | undefined {
  const counts = new Map<string, number>();
  for (const id of ids) if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/**
 * The same parts in another case, with that case's factory fans. An AIO moves
 * to a supported position; if none fits, the CPU gets a tower cooler instead.
 */
export function moveSetup(setup: Setup, c: CaseProfile): { setup: Setup; aioReplaced: boolean } {
  const slots = getSlots(c);
  let fans: InstalledFan[] = getFactoryFans(c, slots);
  let cooler: CpuCooler = setup.cooler;
  let build = setup.build;
  let aioReplaced = false;

  if (cooler.type === "aio") {
    const wanted = cooler;
    const size = [wanted.size, ...AIO_SIZES].find((s) => getAioPositions(c, s).length > 0);
    if (size) {
      const positions = getAioPositions(c, size);
      const position = positions.includes(wanted.position) ? wanted.position : positions[0];
      const radModel = setup.fans.find((f) => f.radiator)?.modelId;
      cooler = { type: "aio", size, position };
      fans = mountAio(fans, slots, position, size).map((f) => (f.radiator && radModel ? { ...f, modelId: radModel } : f));
    } else {
      cooler = { type: "tower", direction: "rear" };
      build = { ...build, coolerId: undefined };
      aioReplaced = true;
    }
  }
  return { setup: { ...setup, caseId: c.id, fans, cooler, build }, aioReplaced };
}

export interface RankRow {
  caseProfile: CaseProfile;
  setup: Setup;
  result: ThermalResult;
  problems: number;
  aioReplaced: boolean;
}

/** Every case with the same parts, best first. Cases where something doesn't fit go last. */
export function rankCases(setup: Setup, mode: "factory" | "suggested", calibration?: Calibration): RankRow[] {
  return allCases()
    .map((c) => {
      const moved = moveSetup(setup, c);
      let next = moved.setup;
      if (mode === "suggested") {
        const [best] = suggestLayouts(next, c, "cool", 9, calibration);
        if (best) next = { ...next, fans: best.fans };
      }
      const result = estimateThermals({ ...next, caseProfile: c, slots: getSlots(c), calibration });
      const problems = countProblems(buildChecks(c, next.gpu, next.cooler, next.build, next.fans));
      return { caseProfile: c, setup: next, result, problems, aioReplaced: moved.aioReplaced };
    })
    .sort((a, b) => Number(a.problems > 0) - Number(b.problems > 0) || b.result.score - a.result.score || a.result.gpu - b.result.gpu);
}
