import { strict as assert } from "node:assert";
import { test } from "node:test";
import { MemoryError, rememberPhrases, type RememberedRow } from "./memory.ts";

const bottle: RememberedRow = { food_id: "food-1", name: "Protein Shake - Vanilla", grams: 330 };
const newId = () => "entry-1";
const run = (value: unknown, rows = [{ ...bottle }], kept = new Set(rows)) => rememberPhrases(value, rows, kept, newId);

test("a phrase remembers the food logged with it, and says so", () => {
  const { remember, notes } = run([{ phrase: " my  usual shake ", food: 0, note: "the ready-made one" }]);
  assert.deepEqual(remember, [{
    phrase: "my usual shake", food_id: "food-1", entry_id: null, default_grams: 330, note: "the ready-made one",
  }]);
  assert.deepEqual(notes, ['Remembered: "my usual shake" means Protein Shake - Vanilla, 330 g.']);
});

test("a food outside the food tables is remembered by its diary entry", () => {
  const rows: RememberedRow[] = [{ food_id: null, name: "Double burger", grams: 300 }];
  const { remember } = run([{ phrase: "my burger", food: 0 }], rows);
  assert.equal(rows[0].id, "entry-1");
  assert.equal(remember[0].entry_id, "entry-1");
  assert.equal(remember[0].food_id, null);
  // One that isn't going into the diary has no entry to point at.
  assert.throws(() => run([{ phrase: "my burger", food: 0 }], rows, new Set()), MemoryError);
});

test("a rule can be stated without eating the food, or taken back", () => {
  const { remember, notes } = run([
    { phrase: "shake", same_as: "entry-9", grams: 330 },
    { phrase: "bar", food_id: "food-2", grams: 50 },
    { phrase: "old one", forget: true },
  ]);
  assert.deepEqual(remember.map((r) => [r.entry_id ?? null, r.food_id ?? null, r.forget ?? false]), [
    ["entry-9", null, false], [null, "food-2", false], [null, null, true],
  ]);
  assert.equal(notes[2], 'Forgot what "old one" means.');
});

test("nothing to remember is fine, and a bad request says what's wrong", () => {
  assert.deepEqual(run(undefined), { remember: [], notes: [] });
  for (const bad of [
    "shake", [{}], [{ phrase: "x".repeat(101), food: 0 }], [{ phrase: "a", food: 3 }], [{ phrase: "a", food: "0" }],
    [{ phrase: "a" }], [{ phrase: "a", food: 0, grams: 0 }], [{ phrase: "a", food: 0, grams: 6000 }],
    [{ phrase: "a", same_as: "entry-9" }],
  ]) {
    assert.throws(() => run(bad), MemoryError, JSON.stringify(bad));
  }
});
