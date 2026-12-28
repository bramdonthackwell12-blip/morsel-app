import { strict as assert } from "node:assert";
import { test } from "node:test";
import { macroEnergyRatio, nutrientProblems, scaleNutrients } from "../../supabase/functions/_shared/nutrition.ts";
import { FOODS } from "./foods.mjs";

const find = (id) => FOODS.find((food) => food.source_id === id) ?? assert.fail(`no ${id}`);
const read = ({ serving }) => [serving["1008"], serving["1004"], serving["1093"], serving["1005"], serving["1003"]];

test("one serving of every food logs exactly what the guide prints", () => {
  for (const food of FOODS) assert.deepEqual(scaleNutrients(food.per_100g, food.grams), food.serving, food.source_id);
});

test("every food has a usable map, a weight and its own slug", () => {
  for (const food of FOODS) {
    assert.deepEqual(nutrientProblems(food.per_100g), [], food.source_id);
    assert.ok(food.grams > 0 && food.grams < 1000, food.source_id);
    for (const id of ["1008", "1003", "1004", "1005", "1093"]) assert.equal(typeof food.serving[id], "number", food.source_id);
  }
  assert.equal(new Set(FOODS.map((food) => food.source_id)).size, FOODS.length);
});

// Catches a mistyped row. Foods under 60 kcal are left out, since rounding alone breaks them.
test("calories agree with protein, carbs and fat", () => {
  for (const food of FOODS.filter((item) => item.serving["1008"] >= 60)) {
    const ratio = macroEnergyRatio(food.per_100g);
    assert.ok(Math.abs(ratio - 1) < 0.2, `${food.source_id} ${ratio}`);
  }
});

test("parts and bigger burgers come from the printed rows", () => {
  // kcal, fat, sodium, carbs, protein
  assert.deepEqual(read(find("bjs-smash-burger")), [820, 49, 3505, 46, 44]);
  assert.deepEqual(read(find("bjs-classic-crispy-chicken-sandwich")), [870, 44, 1835, 76, 41]);
  // Double-Double 610, plus two patties of 110.
  assert.deepEqual(read(find("in-n-out-4x2")), [830, 50, 2030, 42, 54]);
  assert.deepEqual(read(find("in-n-out-4x2-animal-style")), [890, 56, 2090, 42, 54]);
  // 210 + 130 + 180 + 25 + 110 + 5
  assert.deepEqual(read(find("chipotle-typical-bowl")), [660, 20.5, 1610, 68, 50]);
});
