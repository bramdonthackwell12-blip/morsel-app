import { describe, expect, test } from "vitest";
import { listNames, standouts } from "./nutrients";
import type { NutrientRow } from "./types";

const row = (name: string, avg: number | null, goal: { min?: number; max?: number }, known = 30, id = 1): NutrientRow => ({
  nutrient_id: id,
  name,
  unit: "mg",
  category: "minerals",
  sort_order: 0,
  avg_per_day: avg,
  entries_with_data: known,
  entries_total: 30,
  target_min: goal.min ?? null,
  target_max: goal.max ?? null,
});
const names = (report: NutrientRow[]) => {
  const { over, low, unsure } = standouts(report);
  return { over: over.map((r) => r.name), low: low.map((r) => r.name), unsure: unsure.map((r) => r.name) };
};

describe("standouts", () => {
  test("finds what's over a limit and what's low, worst first", () => {
    expect(names([
      row("Saturated Fat", 33, { max: 20 }),
      row("Sodium", 4600, { max: 2300 }),
      row("Fiber", 18, { min: 28 }),
      row("Iron", 7, { min: 18 }),
      row("Calcium", 1200, { min: 1300 }),
      row("Cholesterol", 200, { max: 300 }),
    ])).toEqual({ over: ["Sodium", "Saturated Fat"], low: ["Iron", "Fiber"], unsure: [] });
  });

  test("a low total from too little data isn't called low", () => {
    const { low, unsure } = names([row("Iron", 7, { min: 18 }, 20), row("Vitamin C", 30, { min: 90 }, 19)]);
    expect(low).toEqual(["Iron"]);
    expect(unsure).toEqual(["Vitamin C"]);
  });

  test("over a limit holds however little is known, because missing data only reads low", () => {
    expect(names([row("Sodium", 2400, { max: 2300 }, 3)]).over).toEqual(["Sodium"]);
  });

  test("passing a goal to reach is fine, and so are nutrients with no number, no goal or no foods", () => {
    expect(names([
      row("Vitamin B12", 9, { min: 2.4 }),
      row("Vitamin D", null, { min: 20 }, 0),
      row("Leucine", 5, {}),
      { ...row("Iron", null, { min: 18 }, 0), entries_total: 0 },
    ])).toEqual({ over: [], low: [], unsure: [] });
  });

  test("calories and macros are left to Today", () => {
    expect(names([1008, 1003, 1004, 1005, 9001].map((id) => row(String(id), 1, { min: 100 }, 30, id))))
      .toEqual({ over: [], low: [], unsure: [] });
  });
});

test("names read as a list", () => {
  const rows = ["Iron", "Zinc", "Copper"].map((name) => row(name, 1, {}));
  expect(listNames(rows.slice(0, 1))).toBe("Iron");
  expect(listNames(rows.slice(0, 2))).toBe("Iron and Zinc");
  expect(listNames(rows)).toBe("Iron, Zinc and Copper");
});
