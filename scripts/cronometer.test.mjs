import { strict as assert } from "node:assert";
import { test } from "node:test";
import { buildImport, parseCsv, readDays } from "./cronometer.mjs";

const DAILY = [
  "Date,Energy (kcal),Vitamin D (IU),Net Carbs (g),Carbs (g),Fiber (g),Oxalate (mg),Protein (g),Completed",
  "2025-03-01,2100.25,40.00,180.50,210.75,30.25,40.00,120.25,false",
  "2025-03-02,1800.10,,150.00,170.00,20.00,,120.00,false",
].join("\n");

const SERVINGS = [
  "Day,Group,Food Name,Amount,Category",
  '2025-03-01,"Uncategorized","Nonna’s, Lasagna","3.00 x 5.0 oz","Meals, Entrees, and Sidedishes"',
  '2025-03-01,"Uncategorized","Oats ""rolled""","1.00 cup",""',
  '2025-03-02,"Uncategorized","Banana","1.00 medium","Fruits"',
].join("\r\n");

test("parses quoted fields with commas and doubled quotes", () => {
  const rows = parseCsv(SERVINGS);
  assert.equal(rows.length, 4);
  assert.equal(rows[1][2], "Nonna’s, Lasagna");
  assert.equal(rows[2][2], 'Oats "rolled"');
});

test("maps columns to Morsel nutrients and converts vitamin D to µg", () => {
  const [day] = readDays(DAILY);
  assert.equal(day.nutrients["1008"], 2100.25);
  assert.equal(day.nutrients["1114"], 1);
  assert.equal(day.nutrients["9001"], 180.5);
  assert.equal(day.nutrients["1003"], 120.25);
});

test("leaves out columns Morsel has no nutrient for", () => {
  const [day] = readDays(DAILY);
  assert.equal(Object.keys(day.nutrients).length, 6);
});

test("a blank cell stays unknown instead of becoming zero", () => {
  const [, day] = readDays(DAILY);
  assert.equal("1114" in day.nutrients, false);
});

test("refuses a column it doesn't recognize", () => {
  assert.throws(() => readDays("Date,Mystery (g)\n2025-01-01,3"), /unexpected columns: Mystery/);
});

test("counts each day's foods and numbers them in order", () => {
  const { days, servings } = buildImport(DAILY, SERVINGS);
  assert.deepEqual(days.map((d) => d.foods), [2, 1]);
  assert.deepEqual(servings.map((s) => [s.date, s.position]), [["2025-03-01", 0], ["2025-03-01", 1], ["2025-03-02", 0]]);
  assert.equal(servings[1].category, null);
});
