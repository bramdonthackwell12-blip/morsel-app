import type { FoodEntry, Meal, NutrientValues, SavedMealItem } from "./types";

// For showing a saved meal before it's logged. When it's logged, the database works the
// amounts out itself, so these only ever guide the eye.
export function itemAmount(per100g: NutrientValues, grams: number, id: string): number | null {
  const value = per100g[id];
  return value == null ? null : (value * grams) / 100;
}

// Like the reports: carbs minus fiber, sugar alcohols and allulose, each none when unknown.
export function itemNetCarbs(per100g: NutrientValues, grams: number): number | null {
  const carbs = itemAmount(per100g, grams, "1005");
  if (carbs == null) return null;
  const less = ["1079", "1086", "9002"].reduce((sum, id) => sum + (itemAmount(per100g, grams, id) ?? 0), 0);
  return Math.max(carbs - less, 0);
}

export interface MealTotals {
  kcal: number | null;
  protein: number | null;
  netCarbs: number | null;
  fat: number | null;
}

type Portion = Pick<SavedMealItem, "per_100g" | "grams">;

// Adds up what's known. A total is unknown only when no food has a value for it.
export function mealTotals(items: Portion[]): MealTotals {
  const sum = (amount: (item: Portion) => number | null) => {
    let total: number | null = null;
    for (const item of items) {
      const value = amount(item);
      if (value != null) total = (total ?? 0) + value;
    }
    return total;
  };
  return {
    kcal: sum((item) => itemAmount(item.per_100g, item.grams, "1008")),
    protein: sum((item) => itemAmount(item.per_100g, item.grams, "1003")),
    netCarbs: sum((item) => itemNetCarbs(item.per_100g, item.grams)),
    fat: sum((item) => itemAmount(item.per_100g, item.grams, "1004")),
  };
}

// A diary entry's own totals. An imported day keeps the net carbs it came with.
export function entryTotals(entry: Pick<FoodEntry, "nutrients" | "kcal" | "protein_g" | "fat_g">): MealTotals {
  return {
    kcal: entry.kcal,
    protein: entry.protein_g,
    netCarbs: entry.nutrients["9001"] ?? itemNetCarbs(entry.nutrients, 100),
    fat: entry.fat_g,
  };
}

// Unknown only when nothing in it has a value.
export function kcalTotal(entries: Pick<FoodEntry, "kcal">[]): number | null {
  const known = entries.filter((entry) => entry.kcal != null);
  return known.length ? known.reduce((sum, entry) => sum + Number(entry.kcal), 0) : null;
}

const FRACTIONS: Record<string, string> = { "0.25": "¼", "0.5": "½", "0.75": "¾" };

export function servingsLabel(servings: number): string {
  const whole = Math.floor(servings);
  const fraction = FRACTIONS[String(Math.round((servings - whole) * 100) / 100)];
  const amount = servings === whole
    ? String(whole)
    : fraction ? `${whole || ""}${fraction}` : String(Math.round(servings * 100) / 100);
  return `${amount} serving${servings > 1 ? "s" : ""}`;
}

// The meal a time of day most likely is, for the Log it button's starting choice.
export function slotForHour(hour: number): Meal {
  if (hour >= 4 && hour < 11) return "breakfast";
  if (hour >= 11 && hour < 16) return "lunch";
  if (hour >= 16 && hour < 22) return "dinner";
  return "snack";
}

export interface EntryGroup {
  id: string;
  name: string;
  servings: number | null;
  entries: FoodEntry[];
}

export type DiaryItem = { kind: "food"; entry: FoodEntry } | ({ kind: "group" } & EntryGroup);

// A saved meal's entries become one row, placed where its first entry was.
export function groupEntries(entries: FoodEntry[]): DiaryItem[] {
  const items: DiaryItem[] = [];
  const groups = new Map<string, EntryGroup>();
  for (const entry of entries) {
    if (!entry.group_id) {
      items.push({ kind: "food", entry });
      continue;
    }
    let group = groups.get(entry.group_id);
    if (!group) {
      group = { id: entry.group_id, name: entry.group_name ?? "Meal", servings: entry.group_servings ?? null, entries: [] };
      groups.set(entry.group_id, group);
      items.push({ kind: "group", ...group, entries: group.entries });
    }
    group.entries.push(entry);
  }
  return items;
}
