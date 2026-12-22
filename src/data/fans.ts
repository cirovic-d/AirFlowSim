import type { FanModel } from "../types";
import data from "./fans.json";

/** 120 mm fans with the maker's airflow, pressure and noise. Sorted by name. */
export const FANS: FanModel[] = (data as FanModel[]).slice().sort((a, b) => a.name.localeCompare(b.name));

export function findFan(id: string | undefined): FanModel | undefined {
  return id ? FANS.find((f) => f.id === id) : undefined;
}
