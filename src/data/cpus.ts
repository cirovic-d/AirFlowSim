import type { CpuModel } from "../types";
import data from "./cpus.json";

/** AMD (AM4, AM5) and Intel (LGA1700, LGA1851) processors, in the order of the list. */
export const CPUS: CpuModel[] = data as CpuModel[];

export function findCpu(id: string | undefined): CpuModel | undefined {
  return id ? CPUS.find((c) => c.id === id) : undefined;
}

/**
 * The most the processor draws at stock settings, used here as its power at
 * 100 % load. Intel publishes it (maximum turbo power); for AMD it's the socket
 * power limit (PPT) = TDP × 1.35.
 */
export function cpuMaxPower(cpu: CpuModel) {
  return cpu.maxW ?? Math.round(cpu.tdpW * 1.35);
}
