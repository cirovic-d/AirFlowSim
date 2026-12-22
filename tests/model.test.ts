import { describe, expect, it } from "vitest";
import type { CpuCooler, InstalledFan } from "../src/types";
import { CASES, findCase } from "../src/data/cases";
import { findGpu } from "../src/data/gpus";
import { DEFAULT_BUILD, curveAt, sanitizeCurve } from "../src/lib/build";
import { DEFAULT_GPU, getAioPositions, getAioSizes, mountAio } from "../src/lib/components";
import { buildChecks } from "../src/lib/compat";
import { parseStore, sanitizeSetup, type Setup } from "../src/lib/configs";
import { computeHeatMap } from "../src/lib/heatmap";
import { getFactoryFans, getSlots } from "../src/lib/layout";
import { DEFAULT_LOOKS } from "../src/lib/looks";
import { moveSetup, rankCases, suggestLayouts } from "../src/lib/optimize";
import { fanNoise, sumNoise } from "../src/lib/pressure";
import { decodeSetup, encodeSetup } from "../src/lib/share";
import { calibrate, estimateThermals, type SimInput } from "../src/lib/thermal";

const TOWER: CpuCooler = { type: "tower", direction: "rear" };

function setupFor(caseId: string, patch: Partial<Setup> = {}): Setup {
  const c = findCase(caseId);
  return {
    caseId,
    fans: getFactoryFans(c, getSlots(c)),
    gpu: { ...DEFAULT_GPU, modelId: "asus-tuf-rx-9070-xt" },
    cooler: TOWER,
    fanSpeed: 0.7,
    looks: DEFAULT_LOOKS,
    build: { ...DEFAULT_BUILD, cpuId: "ryzen-7-7800x3d" },
    ...patch,
  };
}

function inputFor(s: Setup): SimInput {
  const c = findCase(s.caseId);
  return { ...s, caseProfile: c, slots: getSlots(c) };
}
const run = (s: Setup) => estimateThermals(inputFor(s));

describe("temperature estimate", () => {
  it("gives sane numbers for every case", () => {
    for (const c of CASES) {
      const r = run(setupFor(c.id));
      for (const v of [r.caseAir, r.gpu, r.cpu, r.noise, r.score]) expect(Number.isFinite(v)).toBe(true);
      expect(r.caseAir).toBeGreaterThan(25);
      expect(r.gpu).toBeLessThanOrEqual(95);
      expect(r.cpu).toBeLessThanOrEqual(r.cpuTjmax);
      expect(r.score).toBeGreaterThanOrEqual(0);
      expect(r.score).toBeLessThanOrEqual(100);
    }
  });

  it("stays in the range reviewers measure", () => {
    // Gamers Nexus (case reviews 2024): about 37–48 °C over ambient on the GPU and
    // 41–54 °C on the CPU under combined load, in cases with good airflow.
    for (const id of ["fractal-torrent", "nzxt-h9-flow-2025", "montech-air-903-max", "lian-li-lancool-216"]) {
      const r = run(setupFor(id));
      expect(r.gpu - 25).toBeGreaterThan(35);
      expect(r.gpu - 25).toBeLessThan(55);
      expect(r.cpu - 25).toBeGreaterThan(38);
      expect(r.cpu - 25).toBeLessThan(75); // this CPU is at its full 162 W limit, reviewers cap theirs lower
    }
  });

  it("follows common sense", () => {
    const base = setupFor("corsair-4000d-airflow");
    const slots = getSlots(findCase(base.caseId));
    const more: InstalledFan[] = [...base.fans, { slotId: slots.find((s) => s.id === "front-2")!.id, direction: "intake" }];
    expect(run({ ...base, fans: more }).gpu).toBeLessThan(run(base).gpu);
    expect(run({ ...base, build: { ...base.build, gpuLoad: 40 } }).gpu).toBeLessThan(run(base).gpu);
    expect(run({ ...base, build: { ...base.build, ambient: 35 } }).gpu).toBeGreaterThan(run(base).gpu);
    const fast = base.fans.map((f) => ({ ...f, rpm: 1800 }));
    expect(run({ ...base, fans: fast }).noise).toBeGreaterThan(run(base).noise);
    const twin = { ...base, build: { ...base.build, coolerId: "thermalright-peerless-assassin-120-se" } };
    expect(run(twin).cpu).toBeLessThan(run(base).cpu);
  });

  it("settles on a point of the fan curve", () => {
    const base = setupFor("fractal-north");
    const r = run({ ...base, build: { ...base.build, fanMode: "curve" } });
    expect(Math.abs(r.curvePct! - curveAt(DEFAULT_BUILD.curve, Math.max(r.gpu, r.cpu)))).toBeLessThan(2);
    const idle = run({ ...base, build: { ...base.build, fanMode: "curve", gpuLoad: 0, cpuLoad: 0 } });
    expect(idle.curvePct!).toBeLessThan(r.curvePct!);
    expect(idle.noise).toBeLessThan(r.noise);
  });

  it("matches measured temperatures after calibration, only for those parts", () => {
    const s = setupFor("antec-c3-argb");
    const input = inputFor(s);
    const calibration = calibrate(input, { gpu: 62, cpu: 70 });
    const r = estimateThermals({ ...input, calibration });
    expect(r.gpu).toBeCloseTo(62, 0);
    expect(r.cpu).toBeCloseTo(70, 0);
    const other = { ...input, gpu: { ...s.gpu, modelId: "sapphire-nitro-rx-7800-xt" }, calibration };
    expect(estimateThermals(other).calibrated.gpu).toBe(false);
  });
});

describe("noise", () => {
  it("adds up like sound does", () => {
    expect(sumNoise([25, 25])).toBeCloseTo(28, 0);
    expect(sumNoise([])).toBe(0);
    expect(fanNoise({ maxRpm: 1800, noiseDba: 30 }, 1800)).toBe(30);
    expect(fanNoise({ maxRpm: 1800, noiseDba: 30 }, 900)).toBeCloseTo(13.4, 0);
  });
});

describe("heat map", () => {
  it("averages to the estimated case air and starts at room temperature", () => {
    for (const id of ["antec-c3-argb", "corsair-4000d-airflow", "nzxt-h7-flow-2024"]) {
      const s = setupFor(id);
      const r = run(s);
      const map = computeHeatMap({ ...inputFor(s), pcieY: 202 }, r, 25);
      const air = [...map.temps].filter((t) => !Number.isNaN(t));
      const mean = air.reduce((a, b) => a + b, 0) / air.length;
      expect(Math.min(...air)).toBeCloseTo(25, 0);
      expect(Math.abs(mean - r.caseAir)).toBeLessThan(4);
      expect(map.max).toBeGreaterThan(r.caseAir);
    }
  });
});

describe("layouts and other cases", () => {
  it("suggests something at least as good as the factory fans", () => {
    const s = setupFor("corsair-4000d-airflow");
    const [best] = suggestLayouts(s, findCase(s.caseId), "cool", 6);
    expect(best.result.score).toBeGreaterThanOrEqual(run(s).score);
    expect(best.count).toBeLessThanOrEqual(6);
    expect(new Set(best.fans.map((f) => f.slotId)).size).toBe(best.fans.length);
  });

  it("the quiet goal is quieter", () => {
    const s = setupFor("fractal-meshify-2");
    const c = findCase(s.caseId);
    expect(suggestLayouts(s, c, "quiet", 6)[0].result.noise).toBeLessThanOrEqual(suggestLayouts(s, c, "cool", 6)[0].result.noise);
  });

  it("keeps the radiator's fans in place", () => {
    const c = findCase("corsair-4000d-airflow");
    const slots = getSlots(c);
    const s = setupFor(c.id, { cooler: { type: "aio", size: 360, position: "front" }, fans: mountAio([], slots, "front", 360) });
    for (const x of suggestLayouts(s, c, "cool", 4)) expect(x.fans.filter((f) => f.radiator)).toHaveLength(3);
  });

  it("moves a build with an AIO to every case", () => {
    const from = findCase("corsair-4000d-airflow");
    const s = setupFor(from.id, { cooler: { type: "aio", size: 360, position: "front" }, fans: mountAio([], getSlots(from), "front", 360) });
    for (const c of CASES) {
      const { setup, aioReplaced } = moveSetup(s, c);
      expect(aioReplaced).toBe(getAioSizes(c).length === 0);
      if (setup.cooler.type === "aio") expect(getAioPositions(c, setup.cooler.size)).toContain(setup.cooler.position);
    }
  });

  it("ranks every case, ones that don't fit last", () => {
    const rows = rankCases(setupFor("antec-c3-argb"), "factory");
    expect(rows).toHaveLength(CASES.length);
    const firstBad = rows.findIndex((r) => r.problems > 0);
    if (firstBad >= 0) expect(rows.slice(firstBad).every((r) => r.problems > 0)).toBe(true);
  });
});

describe("checks", () => {
  const ids = (s: Setup) => buildChecks(findCase(s.caseId), s.gpu, s.cooler, s.build, s.fans);
  it("knows about front radiators, vertical cards and power", () => {
    const c = findCase("corsair-4000d-airflow");
    const aio = setupFor(c.id, {
      cooler: { type: "aio", size: 360, position: "front" },
      fans: mountAio([], getSlots(c), "front", 360),
      build: { ...DEFAULT_BUILD, coolerId: "arctic-liquid-freezer-iii" },
    });
    // 360 − 38 = 322 mm left, the TUF 9070 XT is 330 mm long.
    expect(findGpu("asus-tuf-rx-9070-xt")!.lengthMm).toBe(330);
    expect(ids(aio).find((x) => x.id === "gpuRad")!.fit).toBe("unknown");
    const vertical = setupFor(c.id, { gpu: { ...DEFAULT_GPU, vertical: true } });
    expect(ids(vertical).some((x) => x.id === "vertical")).toBe(true);
    const weak = setupFor(c.id, { build: { ...DEFAULT_BUILD, cpuId: "core-i9-14900k", psuWatts: 550 } });
    expect(ids(weak).find((x) => x.id === "psuWatts")!.fit).toBe("incompatible");
  });
});

describe("saved data", () => {
  it("opens files from old versions", () => {
    const old = { version: 1, configs: [{ id: "a", name: "Old", savedAt: "2026-01-01T00:00:00Z", caseId: "nzxt-h710", fans: [{ slotId: "front-1", direction: "intake" }], gpu: { fans: 2, size: "medium", customLength: 300 }, cooler: { type: "tower", direction: "rear" }, fanSpeed: 0.7 }] };
    const [config] = parseStore(JSON.stringify(old)).configs;
    expect(config.build).toEqual(DEFAULT_BUILD);
    expect(config.looks).toEqual(DEFAULT_LOOKS);
    expect(config.fans).toEqual([{ slotId: "front-1", direction: "intake" }]);
  });

  it("drops anything it doesn't know", () => {
    const s = sanitizeSetup({ caseId: "nzxt-h710", fans: [{ slotId: "front-1", direction: "intake", modelId: "nope", rpm: 99999 }], build: { coolerId: "noctua-nh-d15", curve: [1] }, cooler: { type: "wraith" } })!;
    expect(s.fans[0].modelId).toBeUndefined();
    expect(s.fans[0].rpm).toBe(2000);
    expect(s.build.coolerId).toBeUndefined();
    expect(s.build.curve).toEqual(DEFAULT_BUILD.curve);
    expect(sanitizeCurve([{ t: 90, pct: 90 }, { t: 50, pct: 20 }, { t: 60, pct: 30 }, { t: 70, pct: 10 }]).every((p, i, a) => !i || (p.t > a[i - 1].t && p.pct >= a[i - 1].pct) || p.t === 100)).toBe(true);
  });

  it("survives a trip through a shared link", async () => {
    const s = setupFor("fractal-north", { fans: [{ slotId: "front-1", direction: "intake", rpm: 1500, modelId: "arctic-p12-pst" }] });
    const code = await encodeSetup(s, findCase(s.caseId));
    expect(code).toMatch(/^s-[A-Za-z0-9-]+$/);
    const back = await decodeSetup(`https://example.com/x#${code}`);
    expect(back!.setup).toEqual(s);
    expect(await decodeSetup("s-garbage")).toBeNull();
    expect(await decodeSetup("hello")).toBeNull();
  });
});
