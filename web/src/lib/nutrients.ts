import type { NutrientRow } from "./types";

export const CATEGORIES = [
  { id: "general", label: "General" },
  { id: "carbohydrates", label: "Carbohydrates" },
  { id: "lipids", label: "Fats" },
  { id: "protein", label: "Protein and amino acids" },
  { id: "vitamins", label: "Vitamins" },
  { id: "minerals", label: "Minerals" },
];

// Calories and macros already have the top of Today, with your own targets.
const ON_TODAY = new Set([1008, 1003, 1004, 1005, 9001]);
const LOW = 70;
// Under this share of foods with a number, a low total says more about the labels than the diet.
const ENOUGH_DATA = 2 / 3;

export const percentOf = (row: NutrientRow): number | null => {
  const goal = row.target_min ?? row.target_max;
  return goal && row.avg_per_day !== null ? (row.avg_per_day / goal) * 100 : null;
};

export interface Standouts {
  over: NutrientRow[];
  low: NutrientRow[];
  // Reads low, but too few foods have a number for it to say so.
  unsure: NutrientRow[];
}

// What stands out in a report. Missing data can only make a total read low, so "over" always
// holds and "low" needs enough foods with a number.
export function standouts(report: NutrientRow[]): Standouts {
  const rows = report
    .filter((row) => !ON_TODAY.has(row.nutrient_id) && row.entries_total > 0)
    .map((row) => ({ row, percent: percentOf(row) }));
  const pick = (test: (row: NutrientRow, percent: number) => boolean) =>
    rows.filter(({ row, percent }) => percent !== null && test(row, percent));
  const low = pick((row, percent) => row.target_min !== null && percent < LOW)
    .sort((a, b) => a.percent! - b.percent!)
    .map(({ row }) => row);
  const known = (row: NutrientRow) => row.entries_with_data / row.entries_total >= ENOUGH_DATA;

  return {
    over: pick((row, percent) => row.target_min === null && percent > 100)
      .sort((a, b) => b.percent! - a.percent!)
      .map(({ row }) => row),
    low: low.filter(known),
    unsure: low.filter((row) => !known(row)),
  };
}

// "Vitamin A, Vitamin C and Magnesium"
export const listNames = (rows: NutrientRow[]): string => {
  const names = rows.map((row) => row.name);
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
};
