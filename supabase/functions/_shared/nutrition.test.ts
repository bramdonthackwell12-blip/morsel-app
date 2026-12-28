import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  CARBS,
  convertUnit,
  ENERGY,
  entryColumns,
  fillMissing,
  FAT,
  fromServing,
  macroEnergyRatio,
  nutrientProblems,
  PROTEIN,
  reviewReasons,
  scaleNutrients,
} from "./nutrition.ts";

const egg = { [ENERGY]: 143, [PROTEIN]: 12.6, [FAT]: 9.5, [CARBS]: 0.7, "1087": 56, "1178": null };

test("scales values by grams", () => {
  const scaled = scaleNutrients(egg, 50);
  assert.equal(scaled[ENERGY], 71.5);
  assert.equal(scaled[PROTEIN], 6.3);
  assert.equal(scaled["1087"], 28);
});

test("unknown nutrients stay null and never become zero", () => {
  assert.equal(scaleNutrients(egg, 50)["1178"], null);
  assert.equal(entryColumns(scaleNutrients(egg, 50)).fiber_g, null);
});

test("real zeros stay zero", () => {
  assert.equal(scaleNutrients({ [FAT]: 0 }, 200)[FAT], 0);
});

test("rejects zero, negative and non-numeric grams", () => {
  assert.throws(() => scaleNutrients(egg, 0));
  assert.throws(() => scaleNutrients(egg, -10));
  assert.throws(() => scaleNutrients(egg, Number.NaN));
});

test("avoids floating point noise", () => {
  assert.equal(scaleNutrients({ "1": 0.1 }, 300)["1"], 0.3);
});

test("macro ratio is close to 1 for real food", () => {
  const ratio = macroEnergyRatio(egg)!;
  assert.ok(Math.abs(ratio - 1) < 0.1, `ratio was ${ratio}`);
});

test("macro ratio counts alcohol", () => {
  const beer = { [ENERGY]: 43, [PROTEIN]: 0.5, [FAT]: 0, [CARBS]: 3.6, "1018": 3.9 };
  assert.ok(Math.abs(macroEnergyRatio(beer)! - 1) < 0.15);
});

test("macro ratio is null when a macro is unknown", () => {
  assert.equal(macroEnergyRatio({ [ENERGY]: 100, [PROTEIN]: 5 }), null);
});

test("zero calorie foods pass", () => {
  assert.equal(macroEnergyRatio({ [ENERGY]: 0, [PROTEIN]: 0, [FAT]: 0, [CARBS]: 0 }), 1);
});

test("flags calories that don't match macros", () => {
  const wrong = { [ENERGY]: 500, [PROTEIN]: 1, [FAT]: 1, [CARBS]: 1 };
  assert.equal(reviewReasons(wrong, 100).length, 1);
});

test("flags calories with no protein, carbs or fat", () => {
  const wrong = { [ENERGY]: 200, [PROTEIN]: 0, [FAT]: 0, [CARBS]: 0 };
  assert.deepEqual(reviewReasons(wrong, 100), ["calories but no protein, carbs or fat"]);
  assert.deepEqual(reviewReasons({ [ENERGY]: 2, [PROTEIN]: 0.3, [FAT]: 0, [CARBS]: 0 }, 240), []);
});

test("flags absurd amounts", () => {
  assert.equal(reviewReasons(egg, 5000).length, 1);
});

test("normal food has nothing to review", () => {
  assert.deepEqual(reviewReasons(egg, 100), []);
});

test("filling keeps the food's own numbers and only adds what's missing", () => {
  const label = { [ENERGY]: 274, [PROTEIN]: 12.6, "1093": 480, "1162": null };
  const generic = { [ENERGY]: 250, [PROTEIN]: 15, "1093": 600, "1087": 56, "1162": 2.1, "1178": null };
  const { merged, filled } = fillMissing(label, generic);
  assert.equal(merged[ENERGY], 274);
  assert.equal(merged["1093"], 480);
  assert.equal(merged["1087"], 56);
  assert.equal(merged["1162"], 2.1);
  assert.equal("1178" in merged, false);
  assert.deepEqual(filled.sort(), ["1087", "1162"]);
});

test("filling borrows only vitamins and minerals, never what a label prints", () => {
  const label = { [ENERGY]: 300, [PROTEIN]: 10, [CARBS]: 20 };
  const generic = {
    [ENERGY]: 250, [PROTEIN]: 12, [CARBS]: 22, [FAT]: 9, "1079": 6, "2000": 4, "1258": 3,
    "1253": 40, "1093": 600, "1057": 0, "1018": 0, "1051": 60, "1292": 2, "1213": 0.8,
    "1090": 42, "1095": 2.1, "1114": 0.5,
  };
  const { merged, filled } = fillMissing(label, generic);
  assert.deepEqual(filled.sort(), ["1090", "1095", "1114"]);
  assert.equal(FAT in merged, false);
  assert.equal("1079" in merged, false);
  assert.equal("1093" in merged, false);
});

test("unit changes leave no floating point noise", () => {
  assert.equal(convertUnit(0.0000015, 1_000_000), 1.5);
  assert.equal(convertUnit(0.487179487179487, 1000), 487.179);
  assert.equal(convertUnit(0, 1000), 0);
});

test("a clean nutrient map has no problems", () => {
  assert.deepEqual(nutrientProblems(egg), []);
  assert.deepEqual(nutrientProblems({ [FAT]: 0 }), []);
});

test("a named key is refused, because reports read keys as nutrient IDs", () => {
  const problems = nutrientProblems({ [ENERGY]: 274, sodium: 480, undefined: 3 });
  assert.equal(problems.length, 2);
  assert.match(problems[0], /"sodium" is not a nutrient ID/);
});

test("values must be numbers of 0 or more", () => {
  assert.equal(nutrientProblems({ [ENERGY]: "274" }).length, 1);
  assert.equal(nutrientProblems({ [ENERGY]: -1 }).length, 1);
  assert.equal(nutrientProblems({ [ENERGY]: Number.NaN }).length, 1);
  assert.equal(nutrientProblems({ [ENERGY]: { amount: 274 } }).length, 1);
});

test("anything that isn't a map is refused", () => {
  assert.equal(nutrientProblems(null).length, 1);
  assert.equal(nutrientProblems([274]).length, 1);
  assert.equal(nutrientProblems("274").length, 1);
});

test("a serving's printed numbers come back exactly, whatever weight was estimated for it", () => {
  // BJ's published add-on chicken, which has no weight.
  const printed = { [ENERGY]: 220, [PROTEIN]: 39, [CARBS]: 0, [FAT]: 6, "1093": 851, "1079": null };
  for (const weight of [28, 113, 128, 170, 450, 1234.5]) {
    assert.deepEqual(scaleNutrients(fromServing(printed, weight), weight), printed, `${weight} g`);
  }
  assert.throws(() => fromServing(printed, 0));
  assert.match(nutrientProblems({ kcal: 220 }, "per_serving")[0], /"kcal" is not a nutrient ID/);
  assert.match(nutrientProblems(null, "per_serving")[0], /^per_serving must be/);
});
