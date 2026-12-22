import type { AioSize, CaseProfile, GpuConfig, GpuSize, InstalledFan, MountPosition, Slot } from "../types";
import { findGpu } from "../data/gpus";
import { GPU_THICK, GPU_X, SHROUD_HEIGHT, type Rect } from "./layout";

// ---------- GPU ----------

/** Typical card lengths for the presets, in mm. */
export const GPU_PRESETS: Record<Exclude<GpuSize, "custom">, number> = {
  small: 200,
  medium: 270,
  large: 330,
};

export const GPU_MIN_LENGTH = 100;
export const GPU_MAX_LENGTH = 450;

export const DEFAULT_GPU: GpuConfig = { fans: 2, size: "medium", customLength: 300 };

/** Card length in mm, or null when a custom length is missing or out of range. */
export function getGpuLength(gpu: GpuConfig): number | null {
  const model = findGpu(gpu.modelId);
  if (model) return model.lengthMm;
  if (gpu.size !== "custom") return GPU_PRESETS[gpu.size];
  const ok = Number.isFinite(gpu.customLength) && gpu.customLength >= GPU_MIN_LENGTH && gpu.customLength <= GPU_MAX_LENGTH;
  return ok ? gpu.customLength : null;
}

/** Card with a flow-through cooler (one fan on each side), only for cards from the list. */
export function isFlowThrough(gpu: GpuConfig): boolean {
  return !!findGpu(gpu.modelId)?.flowThrough;
}

/** Where the power connector sits along the card: between the fans on flow-through cards. */
export function gpuConnectorX(gpu: GpuConfig, length: number): number {
  return isFlowThrough(gpu) ? length / getGpuFans(gpu) - 10 : length * 0.62;
}

/** Number of fans on the card (a database card can have 4). */
export function getGpuFans(gpu: GpuConfig): number {
  return findGpu(gpu.modelId)?.fans ?? gpu.fans;
}

/** Card thickness as drawn in the side view, in mm (the default is a dual-slot card). */
export function getGpuThickness(gpu: GpuConfig): number {
  const model = findGpu(gpu.modelId);
  return model ? Math.min(80, Math.max(36, model.thicknessMm)) : GPU_THICK;
}

/** Height of a card (how far it sticks out from the board), mm. A typical value: makers list 110–150 mm. */
export const CARD_WIDTH = 125;

/** Where the card sits in the side view. A vertical card faces the glass, so its wide side is visible. */
export function gpuRect(c: CaseProfile, gpu: GpuConfig, slotY: number): Rect | null {
  const w = getGpuLength(gpu);
  if (w === null) return null;
  if (!gpu.vertical) return { x: GPU_X, y: slotY + 6, w, h: getGpuThickness(gpu) };
  const floor = c.dimensionsMm.height - (c.shroud?.none ? 20 : SHROUD_HEIGHT) - 6;
  return { x: GPU_X, y: Math.min(slotY + 12, floor - CARD_WIDTH), w, h: CARD_WIDTH };
}

export const BOARD_Z = 22; // motherboard surface to the right side panel, mm
const RISER = 50; // room a vertical bracket needs between the board and the card, mm

/**
 * Room between a vertical card's fans and the glass, mm. The board-to-glass
 * distance comes from the case's CPU cooler limit.
 */
export function verticalGap(c: CaseProfile, gpu: GpuConfig): number {
  return Math.round(c.clearanceMm.cpuCoolerMaxHeight - RISER - getGpuThickness(gpu));
}

export type GpuFit = "compatible" | "incompatible" | "unknown";

/** Compares the card with the manufacturer's max GPU length. */
export function getGpuFit(c: CaseProfile, gpu: GpuConfig): GpuFit {
  const length = getGpuLength(gpu);
  const max = c.clearanceMm.gpuMaxLength;
  if (length === null || !max) return "unknown";
  return length <= max ? "compatible" : "incompatible";
}

// ---------- AIO (240 mm or 360 mm) ----------

export const AIO_SIZES: AioSize[] = [240, 360];

/** Positions where this case officially supports a radiator of this size. */
export function getAioPositions(c: CaseProfile, size: AioSize): MountPosition[] {
  return (Object.keys(c.radiatorMounts) as MountPosition[]).filter(
    (p) => c.radiatorMounts[p]!.includes(size) && (c.fanMounts[p]?.max120 ?? 0) >= size / 120,
  );
}

/** Radiator sizes this case supports somewhere. */
export function getAioSizes(c: CaseProfile): AioSize[] {
  return AIO_SIZES.filter((size) => getAioPositions(c, size).length > 0);
}

/** Puts the radiator fans (2 or 3) on the first slots of a position. */
export function mountAio(fans: InstalledFan[], slots: Slot[], position: MountPosition, size: AioSize): InstalledFan[] {
  const radSlots = slots.filter((s) => s.position === position).slice(0, size / 120);
  const radIds = new Set(radSlots.map((s) => s.id));
  const direction = position === "front" || position === "bottom" ? "intake" : "exhaust";
  return [
    ...removeAio(fans).filter((f) => !radIds.has(f.slotId)),
    ...radSlots.map((s) => ({ slotId: s.id, direction, radiator: true }) as InstalledFan),
  ];
}

export function removeAio(fans: InstalledFan[]): InstalledFan[] {
  return fans.filter((f) => !f.radiator);
}
