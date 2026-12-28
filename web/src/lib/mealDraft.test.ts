import { beforeEach, expect, test, vi } from "vitest";
import { addRequest, clearDraft, emptyDraft, readDraft, saveRequest, toMealFood, withGrams, writeDraft } from "./mealDraft";
import type { FoodChoice } from "./types";

const store = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => store.set(key, value),
  removeItem: (key: string) => store.delete(key),
});
beforeEach(() => store.clear());

const hummus: FoodChoice = {
  key: "entry:Hummus", name: "Hummus", detail: "Logged before, 113 g", food_id: "f1", micros_food_id: null,
  source: "web", per_100g: { 1008: 155 }, grams: 113, quantity_text: "4 oz",
};

test("a draft survives the app closing, and is gone once saved", () => {
  const draft = { ...emptyDraft([toMealFood(hummus, 113)]), name: "Bowl", described: ["olive oil"] };
  writeDraft(draft);
  expect(readDraft()).toEqual(draft);
  clearDraft();
  expect(readDraft()).toMatchObject({ name: "", foods: [], described: [] });
});

test("an empty or damaged draft starts fresh", () => {
  writeDraft(emptyDraft());
  expect(store.size).toBe(0);
  for (const bad of ["{", "null", '{"name":"Bowl"}']) {
    store.set("morsel.mealDraft", bad);
    expect(readDraft()).toMatchObject({ name: "", foods: [] });
  }
});

test("the amount in words is kept only while the grams still match it", () => {
  expect(toMealFood(hummus, 113)).toMatchObject({ grams: 113, quantity_text: "4 oz", food_id: "f1", source: "web" });
  expect(toMealFood(hummus, 60).quantity_text).toBe("60 g");
});

test("setting an amount settles the guess about it", () => {
  const guess = { ...toMealFood(hummus, 113), confidence: "low" as const, assumption: "about 4 oz" };
  expect(withGrams(guess, 80)).toMatchObject({ grams: 80, quantity_text: "80 g", confidence: "medium", assumption: null });
  expect(withGrams({ ...guess, confidence: "high" }, 80).confidence).toBe("high");
});

test("what Claude is asked names the meal and says not to log it", () => {
  expect(saveRequest("Chicken bowl", ["6 oz chicken", "1 cup rice"]))
    .toBe('Save this as a meal called "Chicken bowl". Don\'t log it: 6 oz chicken; 1 cup rice');
  expect(addRequest("Chicken bowl", ["2 tbsp olive oil"]))
    .toBe('Add this to my saved meal "Chicken bowl". Don\'t log it: 2 tbsp olive oil');
});
