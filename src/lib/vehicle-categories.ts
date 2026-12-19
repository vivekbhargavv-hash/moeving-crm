import type { VehicleCategory } from "@/db/schema";

/**
 * The three groups leadership reads demand in (Vivek, Dec 2026). The order is
 * the order every grid lists them in: smallest truck first.
 */
export const VEHICLE_CATEGORIES: { value: VehicleCategory; label: string; hint: string }[] = [
  { value: "1t", label: "1T", hint: "Tata Ace" },
  { value: "1_7t", label: "1.7T", hint: "Switch, Eicher, Montra" },
  { value: "hcv", label: "HCV", hint: "Ultra series" },
];

export const NO_CATEGORY = "No category";

export function categoryLabel(value: string | null | undefined) {
  return VEHICLE_CATEGORIES.find((c) => c.value === value)?.label ?? NO_CATEGORY;
}

/** Sort position: the three in order, uncategorised last. */
export function categoryRank(value: string | null | undefined) {
  const i = VEHICLE_CATEGORIES.findIndex((c) => c.value === value);
  return i === -1 ? VEHICLE_CATEGORIES.length : i;
}

export const isVehicleCategory = (v: unknown): v is VehicleCategory =>
  VEHICLE_CATEGORIES.some((c) => c.value === v);
