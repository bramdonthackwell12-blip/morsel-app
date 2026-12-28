// A meal being put together by hand. It's kept on the phone as it changes, so a stray tap or iOS
// closing the app doesn't lose it.
import type { FoodChoice, MealFood } from "./types";

const KEY = "morsel.mealDraft";

export interface MealDraft {
  // Made with the draft and kept until it's saved, so trying again can't save it twice.
  id: string;
  inputId: string;
  name: string;
  foods: MealFood[];
  // Foods Morsel has no numbers for, in words, for Claude to look up.
  described: string[];
}

export const emptyDraft = (foods: MealFood[] = []): MealDraft => ({
  id: crypto.randomUUID(),
  inputId: crypto.randomUUID(),
  name: "",
  foods,
  described: [],
});

export const isBlank = (draft: MealDraft) => !draft.name.trim() && draft.foods.length + draft.described.length === 0;

export function readDraft(): MealDraft {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (typeof saved?.id === "string" && typeof saved.inputId === "string" && typeof saved.name === "string"
      && Array.isArray(saved.foods) && Array.isArray(saved.described)) return saved;
  } catch {
    // Damaged, or storage is off. Start empty.
  }
  return emptyDraft();
}

export function writeDraft(draft: MealDraft) {
  try {
    if (isBlank(draft)) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify(draft));
  } catch {
    // It still lives in memory while the sheet is open.
  }
}

export const clearDraft = () => writeDraft({ ...emptyDraft() });

export const toMealFood = (choice: FoodChoice, grams: number): MealFood => ({
  id: crypto.randomUUID(),
  name: choice.name,
  grams,
  // The amount in words only fits the grams it was logged with.
  quantity_text: grams === choice.grams && choice.quantity_text ? choice.quantity_text : `${grams} g`,
  per_100g: choice.per_100g,
  food_id: choice.food_id,
  micros_food_id: choice.micros_food_id,
  source: choice.source,
  confidence: "high",
  assumption: null,
});

// Setting an amount settles the guess about how much, as it does everywhere else.
export const withGrams = (food: MealFood, grams: number): MealFood => ({
  ...food,
  grams,
  quantity_text: `${grams} g`,
  assumption: null,
  confidence: food.confidence === "low" ? "medium" : food.confidence,
});

// What Claude reads. The process-inbox skill knows these two sentences.
export const saveRequest = (name: string, foods: string[]) =>
  `Save this as a meal called "${name}". Don't log it: ${foods.join("; ")}`;
export const addRequest = (name: string, foods: string[]) =>
  `Add this to my saved meal "${name}". Don't log it: ${foods.join("; ")}`;
