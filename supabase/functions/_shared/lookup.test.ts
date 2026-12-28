import { strict as assert } from "node:assert";
import { test } from "node:test";
import { offNutrients, retryUsda, searchUsda, usdaNutrients } from "./lookup.ts";

test("Open Food Facts grams become our units", () => {
  const map = offNutrients({
    "energy-kcal_100g": 359,
    "proteins_100g": 12.8,
    "sodium_100g": 0.487179487179487,
    "iron_100g": 0.03,
    "magnesium_100g": 0.07,
    "zinc_100g": 0.00183333333333333,
    "vitamin-b1_100g": 0.0002,
    "vitamin-d_100g": 0.0000025,
    "vitamin-b12_100g": 0.0000015,
    "monounsaturated-fat_100g": 2.56410256410256,
  });
  assert.equal(map["1008"], 359);
  assert.equal(map["1003"], 12.8);
  assert.equal(map["1093"], 487.179);
  assert.equal(map["1089"], 30);
  assert.equal(map["1090"], 70);
  assert.equal(map["1095"], 1.833);
  assert.equal(map["1165"], 0.2);
  assert.equal(map["1114"], 2.5);
  assert.equal(map["1178"], 1.5);
  assert.equal(map["1292"], 2.564);
});

test("a zero vitamin or mineral from Open Food Facts stays unknown", () => {
  const map = offNutrients({ "vitamin-d_100g": 0, "iron_100g": 0, "calcium_100g": 0.1875 });
  assert.equal("1114" in map, false);
  assert.equal("1089" in map, false);
  assert.equal(map["1087"], 187.5);
});

test("sugar alcohols are read, since net carbs subtract them", () => {
  assert.equal(offNutrients({ "polyols_100g": 18.3 })["1086"], 18.3);
});

test("a zero the label prints is kept", () => {
  const map = offNutrients({ "trans-fat_100g": 0, "cholesterol_100g": 0, "added-sugars_100g": 0 });
  assert.equal(map["1257"], 0);
  assert.equal(map["1253"], 0);
  assert.equal(map["1235"], 0);
});

test("Open Food Facts values that can't be real are skipped", () => {
  const map = offNutrients({
    "proteins_100g": -1,
    "fat_100g": "12",
    "iron_100g": 180,
    "fiber_100g": Number.NaN,
    "energy-kcal_100g": 540,
  });
  assert.deepEqual(map, { "1008": 540 });
  assert.deepEqual(offNutrients(undefined), {});
});

test("total folates win over folic acid", () => {
  assert.equal(offNutrients({ "vitamin-b9_100g": 0.0001, "folates_100g": 0.0004 })["1177"], 400);
  assert.equal(offNutrients({ "vitamin-b9_100g": 0.0001 })["1177"], 100);
});

test("a USDA value stated per 100 g beats one worked out from a serving", () => {
  const rows = [
    { id: "1008", amount: 359, derivation: "LCGA" },
    { id: "1008", amount: 359, derivation: "LCGA" },
    { id: "1008", amount: 117, derivation: "LCSA" },
    { id: "1087", amount: 160, derivation: "LCSA" },
    { id: "1087", amount: 333, derivation: "LCGA" },
  ];
  assert.deepEqual(usdaNutrients(rows), { "1008": 359, "1087": 333 });
});

test("the first of two equal USDA rows wins", () => {
  const rows = [{ id: "1003", amount: 12.8 }, { id: "1003", amount: 5.56 }];
  assert.equal(usdaNutrients(rows)["1003"], 12.8);
});

test("a direct USDA value beats one folded in from an alternate ID", () => {
  assert.equal(usdaNutrients([{ id: "2047", amount: 140 }, { id: "1008", amount: 143 }])["1008"], 143);
  assert.equal(usdaNutrients([{ id: "1008", amount: 143 }, { id: "2047", amount: 140 }])["1008"], 143);
  assert.equal(usdaNutrients([{ id: "2047", amount: 140 }, { id: "2048", amount: 141 }])["1008"], 140);
});

test("USDA rows without a usable ID or amount are skipped", () => {
  const rows = [{ id: "undefined", amount: 3 }, { id: "1003", amount: null }, { id: "1004", amount: 0 }];
  assert.deepEqual(usdaNutrients(rows), { "1004": 0 });
});

// Answers with each status in turn, and counts the requests.
function fakeUsda(statuses: number[]) {
  const usda = {
    requests: 0,
    send: () => Promise.resolve(new Response("{}", { status: statuses[usda.requests++] })),
  };
  return usda;
}

test("a USDA request that fails at random is sent again", async () => {
  const usda = fakeUsda([400, 503, 200]);
  assert.equal((await retryUsda(usda.send, [0, 0, 0])).status, 200);
  assert.equal(usda.requests, 3);
});

test("a USDA request that keeps failing gives up and says why", async () => {
  const usda = fakeUsda([400, 400, 400, 200]);
  await assert.rejects(retryUsda(usda.send, [0, 0]), /USDA returned 400/);
  assert.equal(usda.requests, 3);
});

test("a missing USDA food or a rate limit isn't retried", async () => {
  for (const status of [404, 429]) {
    const usda = fakeUsda([status, 200]);
    await assert.rejects(retryUsda(usda.send, [0]), new RegExp(`USDA returned ${status}`));
    assert.equal(usda.requests, 1);
  }
});

test("a USDA search gets its foods after a random failure", async (t) => {
  // deno-lint-ignore no-explicit-any
  const globals = globalThis as any;
  const { Deno: deno } = globals;
  globals.Deno = { env: { get: () => "test-key" } };
  t.after(() => {
    globals.Deno = deno;
  });
  const foods = [{ fdcId: 1, description: "Oats", dataType: "Branded", foodNutrients: [{ nutrientId: 1008, value: 380 }] }];
  const fetched = t.mock.method(globalThis, "fetch", () =>
    Promise.resolve(fetched.mock.callCount() === 0 ? new Response("", { status: 400 }) : Response.json({ foods })));
  const found = await searchUsda("oats", true);
  assert.equal(fetched.mock.callCount(), 2);
  assert.deepEqual(found.map((food) => [food.ref, food.per_100g]), [["usda:1", { "1008": 380 }]]);
});
