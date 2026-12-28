import { strict as assert } from "node:assert";
import { test } from "node:test";
import { expandSavedMeal, MealError, mealItem, mealName, type SavedMeal } from "./meals.ts";

const bowl: SavedMeal = {
  id: "meal-1",
  name: "Chicken bowl",
  items: [
    {
      id: "rice", name: "Brown rice", grams: 250, quantity_text: "1 package", position: 1,
      per_100g: { "1008": 130, "1003": 2.7, "1005": 28, "1004": 0.3, "1079": 0.4 },
      food_id: null, micros_food_id: "usda-rice", source: "web",
    },
    {
      id: "chicken", name: "Chicken breast", grams: 200, quantity_text: "200 g", position: 0,
      per_100g: { "1008": 165, "1003": 31, "1005": 0, "1004": 3.6, "1162": null },
      food_id: "usda-chicken", micros_food_id: null, source: "usda",
    },
  ],
};

const rows = (log = {}) => expandSavedMeal(bowl, log, "group-1").map((r) => r.row);

test("logs every food in its saved order, grouped under the meal", () => {
  const logged = rows({ meal: "dinner" });
  assert.deepEqual(logged.map((r) => r.name), ["Chicken breast", "Brown rice"]);
  assert.deepEqual(logged.map((r) => r.grams), [200, 250]);
  assert.equal(logged[0].kcal, 330);
  assert.equal(logged[1].kcal, 325);
  for (const row of logged) {
    assert.equal(row.group_id, "group-1");
    assert.equal(row.group_name, "Chicken bowl");
    assert.equal(row.saved_meal_id, "meal-1");
    assert.equal(row.meal, "dinner");
    assert.equal(row.confidence, "high");
  }
  assert.equal(logged[1].quantity_text, "1 package");
  assert.equal(logged[1].micros_food_id, "usda-rice");
});

test("servings scale every amount, and an unknown nutrient stays unknown", () => {
  const half = rows({ servings: 0.5 });
  assert.deepEqual(half.map((r) => r.grams), [100, 125]);
  assert.equal(half[0].kcal, 165);
  assert.equal(half[0].nutrients["1162"], null);
  assert.equal(half[0].group_servings, 0.5);
  // "1 package" isn't true of half a package, so the grams show instead.
  assert.equal(half[1].quantity_text, null);
});

test("a changed amount replaces that food's amount and isn't scaled", () => {
  const changed = rows({ servings: 2, grams: { chicken: 300 } });
  assert.deepEqual(changed.map((r) => r.grams), [300, 500]);
  assert.equal(changed[0].quantity_text, "300 g");
});

test("leave_out takes a food out", () => {
  assert.deepEqual(rows({ leave_out: ["rice"] }).map((r) => r.name), ["Chicken breast"]);
});

test("refuses ids from another meal, bad servings and an empty result", () => {
  assert.throws(() => rows({ leave_out: ["cheese"] }), MealError);
  assert.throws(() => rows({ grams: { cheese: 30 } }), MealError);
  assert.throws(() => rows({ grams: { chicken: 0 } }), MealError);
  assert.throws(() => rows({ servings: 0 }), MealError);
  assert.throws(() => rows({ servings: 11 }), MealError);
  assert.throws(() => rows({ servings: "lots" }), MealError);
  assert.throws(() => rows({ leave_out: ["rice", "chicken"] }), MealError);
});

test("a failed check still lowers confidence for a saved food", () => {
  const odd: SavedMeal = {
    ...bowl,
    items: [{ ...bowl.items[0], per_100g: { "1008": 500, "1003": 1, "1005": 1, "1004": 1 } }],
  };
  const [logged] = expandSavedMeal(odd, {}, "g");
  assert.equal(logged.row.confidence, "low");
  assert.equal(logged.row.confidence, "low");
  assert.match(logged.row.reasoning, /^From your saved meal Chicken bowl\. calories don't match/);
});

test("meal names are tidied and limited", () => {
  assert.equal(mealName("  chicken   bowl "), "Chicken bowl");
  assert.equal(mealName("Nana's bowl"), "Nana's bowl");
  assert.throws(() => mealName("   "), MealError);
  assert.throws(() => mealName("x".repeat(81)), MealError);
  assert.throws(() => mealName(undefined), MealError);
});

test("a saved item keeps only what it needs to log again", () => {
  const item = mealItem({ ...rows()[0], kcal: 330 } as never);
  assert.deepEqual(Object.keys(item).sort(), ["assumption", "confidence", "food_id", "grams", "micros_food_id", "name", "per_100g", "quantity_text", "source"]);
});

const guessed: SavedMeal = {
  ...bowl,
  items: [{ ...bowl.items[0], confidence: "low", assumption: "assumed a 250 g pouch" }, bowl.items[1]],
};
const riceOf = (log = {}) => expandSavedMeal(guessed, log, "g").find((r) => r.row.name === "Brown rice")!;

test("a guess saved in a meal is still a guess when it's logged", () => {
  const rice = riceOf();
  assert.equal(rice.row.confidence, "low");
  assert.equal(rice.row.assumption, "assumed a 250 g pouch");
  assert.equal(rice.row.confidence, "low");
  // The log being sure of itself doesn't settle what the saved food guessed.
  assert.equal(riceOf({ confidence: "high" }).row.confidence, "low");
  assert.equal(riceOf({ assumption: "read bole as bowl" }).row.assumption, "read bole as bowl. assumed a 250 g pouch");
  // A food that wasn't a guess is as sure as the log.
  assert.equal(expandSavedMeal(guessed, { confidence: "medium" }, "g")[0].row.confidence, "medium");
});

test("saying the amount settles the guess about it", () => {
  const rice = riceOf({ grams: { rice: 240 } });
  assert.equal(rice.row.confidence, "medium");
  assert.equal(rice.row.assumption, null);
});

test("saving a food as a meal keeps its notes", () => {
  const item = mealItem(riceOf().row as never);
  assert.equal(item.confidence, "low");
  assert.equal(item.assumption, "assumed a 250 g pouch");
});
