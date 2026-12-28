// Saved meals, such as "chicken bowl". Logging one turns its saved foods into diary rows.
// Servings and changed amounts are applied here, so the arithmetic never comes from Claude.
import { entryColumns, type NutrientMap, reviewReasons, scaleNutrients } from "./nutrition.ts";

export const MAX_SERVINGS = 10;
export const MAX_GRAMS = 5000;
export const MAX_NAME = 80;

export interface SavedMealItem {
  id: string;
  name: string;
  grams: number;
  quantity_text: string | null;
  per_100g: NutrientMap;
  food_id: string | null;
  micros_food_id: string | null;
  source: string;
  position: number;
  confidence?: string;
  assumption?: string | null;
}

export interface SavedMeal {
  id: string;
  name: string;
  items: SavedMealItem[];
}

// How the agent asks for a saved meal: "half a chicken bowl, no cheese, 300 g of chicken".
export interface MealLog {
  servings?: unknown;
  leave_out?: unknown;
  grams?: unknown;
  meal?: string | null;
  diary_date?: string | null;
  eaten_at?: string | null;
  confidence?: string;
  assumption?: string | null;
}

export class MealError extends Error {}

const CONFIDENCE = ["low", "medium", "high"];

// The less certain of two. A food that was a guess stays one, however sure the new log is.
export function lessSure(a: string, b: string): string {
  return CONFIDENCE.indexOf(a) <= CONFIDENCE.indexOf(b) ? a : b;
}

// Setting an amount settles the guess about how much, so what's left is the choice of food.
export function amountSet(confidence: string | undefined): string {
  return confidence === "low" ? "medium" : confidence ?? "high";
}

const round = (value: number) => Math.round(value * 1000) / 1000;

// A meal's name as it's saved: trimmed, first letter capital, the rest as said.
export function mealName(value: unknown): string {
  const name = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (!name || name.length > MAX_NAME) throw new MealError(`a meal needs a name of 1 to ${MAX_NAME} characters`);
  return name[0].toUpperCase() + name.slice(1);
}

export function servingsOf(value: unknown, label: string): number {
  const servings = value === undefined || value === null ? 1 : Number(value);
  if (!(servings > 0) || servings > MAX_SERVINGS) {
    throw new MealError(`${label}: servings must be more than 0 and at most ${MAX_SERVINGS}`);
  }
  return servings;
}

// Item ids the agent named must belong to the meal, so a typo can't change another meal.
export function itemIds(meal: SavedMeal, value: unknown, field: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new MealError(`${field} must be a list of item ids`);
  const known = new Set(meal.items.map((item) => item.id));
  for (const id of value) {
    if (!known.has(id)) throw new MealError(`${meal.name} has no food with id ${id}. Use the item ids in context.saved_meals`);
  }
  return value as string[];
}

export function itemGrams(meal: SavedMeal, value: unknown): Record<string, number> {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new MealError("grams must map item ids to amounts, like {\"<item id>\": 300}");
  }
  const entries = Object.entries(value as Record<string, unknown>);
  itemIds(meal, entries.map(([id]) => id), "grams");
  return Object.fromEntries(entries.map(([id, raw]) => {
    const grams = Number(raw);
    if (!(grams > 0) || grams > MAX_GRAMS) {
      throw new MealError(`${meal.name}: an amount must be more than 0 and at most ${MAX_GRAMS} g`);
    }
    return [id, grams];
  }));
}

// Servings scale every saved amount. A grams override is the amount eaten of that food, so
// servings don't scale it.
export function expandSavedMeal(meal: SavedMeal, log: MealLog, groupId: string) {
  const servings = servingsOf(log.servings, meal.name);
  const leaveOut = new Set(itemIds(meal, log.leave_out, "leave_out"));
  const changed = itemGrams(meal, log.grams);

  const items = [...meal.items]
    .sort((a, b) => a.position - b.position)
    .filter((item) => !leaveOut.has(item.id));
  if (items.length === 0) throw new MealError(`${meal.name}: leave_out takes out every food`);

  return items.map((item) => {
    const override = changed[item.id];
    const grams = override ?? round(Number(item.grams) * servings);
    const nutrients = scaleNutrients(item.per_100g, grams);
    const reasons = reviewReasons(item.per_100g, grams);
    const saved = override !== undefined ? amountSet(item.confidence) : item.confidence ?? "high";
    const confidence = reasons.length > 0 ? "low" : lessSure(log.confidence ?? "high", saved);
    const assumed = [log.assumption, override !== undefined ? null : item.assumption].filter(Boolean).join(". ");
    return {
      row: {
        food_id: item.food_id,
        micros_food_id: item.micros_food_id,
        name: item.name,
        diary_date: log.diary_date ?? null,
        eaten_at: log.eaten_at ?? null,
        meal: log.meal ?? null,
        quantity_text: override !== undefined ? `${grams} g` : servings === 1 ? item.quantity_text : null,
        grams,
        per_100g: item.per_100g,
        nutrients,
        ...entryColumns(nutrients),
        source: item.source,
        confidence,
        assumption: assumed || null,
        reasoning: [`From your saved meal ${meal.name}`, ...reasons].join(". "),
        saved_meal_id: meal.id,
        group_id: groupId,
        group_name: meal.name,
        group_servings: servings,
      },
    };
  });
}

// What a saved meal keeps of a diary row: enough to log it again with the same numbers.
export function mealItem(row: {
  food_id?: string | null;
  micros_food_id?: string | null;
  name: string;
  quantity_text?: string | null;
  grams: number;
  per_100g: NutrientMap;
  source: string;
  confidence?: string;
  assumption?: string | null;
}) {
  return {
    food_id: row.food_id ?? null,
    micros_food_id: row.micros_food_id ?? null,
    name: row.name,
    quantity_text: row.quantity_text ?? null,
    grams: row.grams,
    per_100g: row.per_100g,
    source: row.source,
    confidence: row.confidence ?? "high",
    assumption: row.assumption ?? null,
  };
}
