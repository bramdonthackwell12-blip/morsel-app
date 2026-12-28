// What the live demo's made-up person eats. Only the demo uses this, so none of it reaches the
// published app.
import { type ReadFood, readMeal } from "./demoReader";
import type { Meal } from "./types";

// A steady "random" number from 0 to 1 for a day, so the made-up history looks the same on every visit.
export function chance(date: string, salt: number): number {
  let hash = 2166136261 ^ salt;
  for (const char of date) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  hash = Math.imul(hash ^ (hash >>> 15), 2246822507);
  return ((hash ^ (hash >>> 13)) >>> 0) / 4294967296;
}

const BREAKFASTS = ["2 eggs, 2 slices of toast, butter and a coffee", "oatmeal, a banana, almonds and a coffee", "greek yogurt, a banana and almonds", "2 eggs, a slice of toast and orange juice"];
const LUNCHES = ["a burrito", "a burrito and an apple", "2 slices of pizza and an apple", "a burger and fries", "a burrito and orange juice"];
const DINNERS = ["salmon, a cup of rice and broccoli", "chicken, 2 cups of rice and broccoli", "3 slices of pizza and a beer", "2 slices of pizza and broccoli", "chicken, a cup of rice and an avocado"];
const SNACKS = ["a protein shake and an apple", "greek yogurt and a banana", "a protein shake", "almonds and an apple"];

// What a made-up person ate on a day. The days differ, and a food is always the same food: two eggs
// have the same calories every time.
export function demoDay(date: string, today: string): { meal: Meal; foods: ReadFood[] }[] {
  const pick = (list: string[], salt: number) => readMeal(list[Math.floor(chance(date, salt) * list.length)]).foods;
  // Dinner is left for you to log.
  if (date === today) return [{ meal: "breakfast", foods: readMeal("2 eggs and a slice of toast").foods }, { meal: "lunch", foods: readMeal("a burrito").foods }];
  const day: { meal: Meal; foods: ReadFood[] }[] = [{ meal: "breakfast", foods: pick(BREAKFASTS, 1) }, { meal: "lunch", foods: pick(LUNCHES, 2) }];
  // Some days dinner goes unlogged, and snacks come and go through the year.
  if (chance(date, 3) < 0.12) return day;
  day.push({ meal: "dinner", foods: pick(DINNERS, 4) });
  const month = Number(date.slice(5, 7)) + Number(date.slice(8)) / 31;
  if (chance(date, 5) < 0.6 + 0.35 * Math.sin(month * 1.05)) day.push({ meal: "snack", foods: pick(SNACKS, 6) });
  return day;
}

// The rest of the report's rows, with FDA Daily Values.
export const MORE_NUTRIENTS: [number, string, string, string, number | null, number | null][] = [
  [2000, "Sugars", "g", "carbohydrates", null, null],
  [1253, "Cholesterol", "mg", "lipids", null, 300],
  [1106, "Vitamin A", "µg", "vitamins", 900, null],
  [1165, "Thiamin (B1)", "mg", "vitamins", 1.2, null],
  [1166, "Riboflavin (B2)", "mg", "vitamins", 1.3, null],
  [1167, "Niacin (B3)", "mg", "vitamins", 16, null],
  [1175, "Vitamin B6", "mg", "vitamins", 1.7, null],
  [1177, "Folate", "µg", "vitamins", 400, null],
  [1178, "Vitamin B12", "µg", "vitamins", 2.4, null],
  [1180, "Choline", "mg", "vitamins", 550, null],
  [1185, "Vitamin K", "µg", "vitamins", 120, null],
  [1090, "Magnesium", "mg", "minerals", 420, null],
  [1091, "Phosphorus", "mg", "minerals", 1250, null],
  [1092, "Potassium", "mg", "minerals", 4700, null],
  [1095, "Zinc", "mg", "minerals", 11, null],
  [1103, "Selenium", "µg", "minerals", 55, null],
];
