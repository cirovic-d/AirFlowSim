import { describe, expect, it } from "vitest";
import { CASES } from "../src/data/cases";
import { GPUS, gpuName, searchGpus } from "../src/data/gpus";
import { CPUS, cpuMaxPower } from "../src/data/cpus";
import { FANS } from "../src/data/fans";
import { COOLERS } from "../src/data/coolers";
import { BOARD_FORMATS } from "../src/lib/build";
import { getFactoryFans, getSlots } from "../src/lib/layout";

const POSITIONS = ["front", "top", "side", "bottom", "rear"];
const between = (v: number, lo: number, hi: number) => {
  expect(v).toBeGreaterThanOrEqual(lo);
  expect(v).toBeLessThanOrEqual(hi);
};
const uniqueIds = (list: { id: string }[]) => expect(new Set(list.map((x) => x.id)).size).toBe(list.length);
const hasSources = (x: { sources: string[] }) => {
  expect(x.sources.length).toBeGreaterThan(0);
  for (const url of x.sources) expect(() => new URL(url)).not.toThrow();
};

describe("cases", () => {
  it("have unique ids", () => uniqueIds(CASES));
  it.each(CASES.map((c) => [c.id, c] as const))("%s is complete", (_, c) => {
    hasSources(c);
    between(c.dimensionsMm.depth, 250, 700);
    between(c.dimensionsMm.width, 150, 350);
    between(c.dimensionsMm.height, 300, 700);
    between(c.clearanceMm.gpuMaxLength, 200, 520);
    between(c.clearanceMm.cpuCoolerMaxHeight, 100, 220);
    for (const f of c.motherboards?.formats ?? []) expect(BOARD_FORMATS).toContain(f);
    for (const p of [...Object.keys(c.fanMounts), ...Object.keys(c.radiatorMounts)]) expect(POSITIONS).toContain(p);
    if (c.verticalSlots !== undefined) between(c.verticalSlots, 0, 4);

    // Every fan is inside the case, and the factory fans have a place to go.
    const slots = getSlots(c);
    for (const s of slots) {
      between(s.cx, 0, c.dimensionsMm.depth);
      between(s.cy, 0, c.dimensionsMm.height);
    }
    expect(getFactoryFans(c, slots)).toHaveLength(c.factoryFans.reduce((n, g) => n + g.count, 0));
  });
});

describe("parts", () => {
  it("have unique ids", () => [GPUS, CPUS, FANS, COOLERS].forEach(uniqueIds));

  it.each(GPUS.map((g) => [g.id, g] as const))("graphics card %s", (_, g) => {
    hasSources(g);
    between(g.lengthMm, 150, 400);
    between(g.thicknessMm, 35, 80);
    between(g.fans, 1, 4);
    between(g.powerW, 75, 600);
    expect(["AMD", "NVIDIA", "Intel"]).toContain(g.vendor);
  });

  it.each(CPUS.map((c) => [c.id, c] as const))("processor %s", (_, c) => {
    hasSources(c);
    between(cpuMaxPower(c), 65, 280);
    between(c.tjmaxC, 85, 110);
    if (c.vendor === "Intel") expect(c.maxW).toBeDefined();
  });

  it.each(FANS.map((f) => [f.id, f] as const))("fan %s", (_, f) => {
    hasSources(f);
    between(f.maxRpm, 1000, 3500);
    between(f.cfm, 30, 110);
    between(f.pressureMm, 0.5, 8);
    between(f.noiseDba, 15, 45);
    between(f.thickMm, 15, 30);
  });

  it.each(COOLERS.map((c) => [c.id, c] as const))("cooler %s", (_, c) => {
    hasSources(c);
    if (c.type === "tower") between(c.heightMm, 100, 175);
    else expect(c.sizes.length).toBeGreaterThan(0);
  });
});

describe("graphics card search", () => {
  it("finds the right card first", () => {
    expect(gpuName(searchGpus("3070 ti founders")[0])).toBe("NVIDIA RTX 3070 Ti Founders Edition");
    expect(searchGpus("tuf 9070xt").map((g) => g.id)).toEqual(["asus-tuf-rx-9070-xt"]);
    expect(searchGpus("red dragon 6800").map((g) => g.id)).toEqual(["powercolor-red-dragon-rx-6800"]);
    expect(searchGpus("4070").length).toBeGreaterThan(10);
  });
});
