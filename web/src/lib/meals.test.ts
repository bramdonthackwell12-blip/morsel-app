import { describe, expect, it } from "vitest";
import { entryTotals, groupEntries, itemNetCarbs, kcalTotal, mealTotals, servingsLabel, slotForHour } from "./meals";
import type { FoodEntry } from "./types";

describe("totals of what's logged", () => {
  it("an entry's net carbs come from its own numbers, and an imported day keeps its own", () => {
    const entry = { kcal: 300, protein_g: 10, fat_g: null, nutrients: { 1005: 40, 1079: 6 } };
    expect(entryTotals(entry)).toEqual({ kcal: 300, protein: 10, netCarbs: 34, fat: null });
    expect(entryTotals({ ...entry, nutrients: { 1005: 150, 1079: 9, 9001: 138 } }).netCarbs).toBe(138);
    expect(entryTotals({ ...entry, nutrients: {} }).netCarbs).toBeNull();
  });

  it("a meal's calories skip unknowns, and stay unknown when none are known", () => {
    expect(kcalTotal([{ kcal: 100 }, { kcal: null }, { kcal: 50.5 }])).toBe(150.5);
    expect(kcalTotal([{ kcal: null }])).toBeNull();
    expect(kcalTotal([{ kcal: 0 }])).toBe(0);
  });
});

const rice = { per_100g: { 1008: 130, 1003: 2.7, 1005: 28, 1004: 0.3, 1079: 0.4 }, grams: 250 };
const chicken = { per_100g: { 1008: 165, 1003: 31, 1005: 0, 1004: 3.6 }, grams: 200 };
const mystery = { per_100g: { 1008: 50, 1003: null }, grams: 100 };

describe("mealTotals", () => {
  it("adds up every food", () => {
    const totals = mealTotals([rice, chicken]);
    expect(totals.kcal).toBeCloseTo(655);
    expect(totals.protein).toBeCloseTo(68.75);
    expect(totals.fat).toBeCloseTo(7.95);
    expect(totals.netCarbs).toBeCloseTo(69);
  });

  it("skips what's unknown, and stays unknown only when nothing is known", () => {
    expect(mealTotals([chicken, mystery]).protein).toBeCloseTo(62);
    expect(mealTotals([mystery]).protein).toBeNull();
    expect(mealTotals([mystery]).netCarbs).toBeNull();
    expect(mealTotals([]).kcal).toBeNull();
  });

  it("net carbs take off sugar alcohols and allulose", () => {
    expect(itemNetCarbs({ 1005: 20, 1079: 5, 1086: 8, 9002: 3 }, 100)).toBe(4);
    expect(itemNetCarbs({ 1005: 2, 1079: 5 }, 100)).toBe(0);
  });
});

describe("servingsLabel", () => {
  it("writes common fractions", () => {
    expect(servingsLabel(0.5)).toBe("½ serving");
    expect(servingsLabel(1)).toBe("1 serving");
    expect(servingsLabel(1.5)).toBe("1½ servings");
    expect(servingsLabel(2)).toBe("2 servings");
    expect(servingsLabel(0.75)).toBe("¾ serving");
    expect(servingsLabel(1.3)).toBe("1.3 servings");
  });
});

describe("slotForHour", () => {
  it("follows the diary day, which starts at 4 am", () => {
    expect(slotForHour(8)).toBe("breakfast");
    expect(slotForHour(12)).toBe("lunch");
    expect(slotForHour(19)).toBe("dinner");
    expect(slotForHour(23)).toBe("snack");
    expect(slotForHour(2)).toBe("snack");
  });
});

describe("groupEntries", () => {
  const entry = (id: string, group?: string): FoodEntry => ({
    id, input_id: null, name: id, diary_date: "2026-12-19", eaten_at: null, meal: "dinner",
    quantity_text: null, grams: 100, nutrients: {}, kcal: 100, protein_g: null, carbs_g: null,
    fat_g: null, fiber_g: null, source: "usda", confidence: "high", assumption: null, reasoning: null,
    group_id: group ?? null, group_name: group ? `Meal ${group}` : null, group_servings: group ? 1 : null,
  });

  it("puts a meal's foods in one row where its first food was", () => {
    const items = groupEntries([entry("a"), entry("b", "g1"), entry("c"), entry("d", "g1")]);
    expect(items.map((item) => (item.kind === "food" ? item.entry.id : item.name))).toEqual(["a", "Meal g1", "c"]);
    const group = items[1];
    expect(group.kind === "group" && group.entries.map((e) => e.id)).toEqual(["b", "d"]);
  });

  it("keeps two logs of the same meal apart", () => {
    const items = groupEntries([entry("a", "g1"), entry("b", "g2")]);
    expect(items).toHaveLength(2);
  });
});
