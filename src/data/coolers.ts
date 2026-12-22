import type { AioSize, CoolerModel } from "../types";
import data from "./coolers.json";

export type TowerModel = Extract<CoolerModel, { type: "tower" }>;
export type AioModel = Extract<CoolerModel, { type: "aio" }>;

export const COOLERS: CoolerModel[] = (data as CoolerModel[]).slice().sort((a, b) => a.name.localeCompare(b.name));
export const TOWERS = COOLERS.filter((c): c is TowerModel => c.type === "tower");
export const AIOS = COOLERS.filter((c): c is AioModel => c.type === "aio");

export function findCooler(id: string | undefined): CoolerModel | undefined {
  return id ? COOLERS.find((c) => c.id === id) : undefined;
}

export function findTower(id: string | undefined): TowerModel | undefined {
  return TOWERS.find((c) => c.id === id);
}

export function findAio(id: string | undefined, size?: AioSize): AioModel | undefined {
  return AIOS.find((c) => c.id === id && (!size || c.sizes.includes(size)));
}

/** Radiator thickness, mm. 27 mm is the common size when the maker's figure isn't confirmed. */
export const DEFAULT_RAD_THICK = 27;
export function radiatorThickness(id: string | undefined) {
  return findAio(id)?.radiatorMm ?? DEFAULT_RAD_THICK;
}
