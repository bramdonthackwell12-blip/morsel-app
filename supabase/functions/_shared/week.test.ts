import { strict as assert } from "node:assert";
import { test } from "node:test";
import { standouts } from "../../../web/src/lib/nutrients.ts";
import { type Facts, reviewProblems, type WeekData, weekFacts, type WeekNutrient } from "./week.ts";

const nutrient = (id: number, name: string, change: Partial<WeekNutrient> = {}): WeekNutrient => ({
  id, name, unit: "mg", average: 100, before: 100, with_data: 10, entries: 10, before_with_data: 10, before_entries: 10, min: 100, max: null, total: 400, foods: [], ...change,
});

const data: WeekData = {
  days: [
    { date: "2026-12-21", finished: true, kcal: 2100.4 },
    { date: "2026-12-22", finished: true, kcal: 2250 },
    { date: "2026-12-23", finished: true, kcal: 2190 },
    { date: "2026-12-24", finished: false, kcal: 640 },
    { date: "2026-12-25", finished: true, kcal: 2460 },
  ],
  before: { logged: 21, finished: 11 },
  nutrients: [
    nutrient(1008, "Energy", { unit: "kcal", average: 2250.003, before: 1800.2, min: 2000.1 }),
    nutrient(1005, "Carbohydrates", { average: 10, min: 275 }),
    nutrient(9001, "Net Carbs", { unit: "g", average: 220.1, before: 150, min: 200 }),
    nutrient(1079, "Fiber", { unit: "g", average: 22.4, min: 28 }),
    nutrient(1093, "Sodium", {
      average: 4140.2, before: 3300, min: null, max: 2300, total: 16560.8,
      foods: [{ name: "Canned tomato soup", amount: 2490, times: 1 }, { name: "Turkey sandwich", amount: 1990, times: 1 }],
    }),
    nutrient(1258, "Saturated Fat", { unit: "g", average: 38.4, min: null, max: 20 }),
    nutrient(1253, "Cholesterol", { average: 240, min: null, max: 300 }),
    nutrient(1092, "Potassium", { average: 2870, min: 4700, with_data: 8 }),
    nutrient(1090, "Magnesium", { average: 247.3, min: 420, with_data: 7 }),
    nutrient(1114, "Vitamin D", { unit: "µg", average: 7.1, min: 20, with_data: 5 }),
    nutrient(1165, "Thiamin (B1)", { average: 0.2, min: 1.2, with_data: 2 }),
    nutrient(1180, "Choline", { average: null, before: null, with_data: 0, min: 550, total: null }),
  ],
};
const facts: Facts = weekFacts("2026-12-21", data);

test("the week lists all seven days and says which counted", () => {
  assert.equal(facts.week, "Mon, Dec 21 to Sun, Dec 27");
  assert.equal(facts.finished_days, 4);
  assert.equal(facts.days.length, 7);
  assert.deepEqual(facts.days[0], { day: "Mon, Dec 21", calories: 2100, counted: true });
  assert.deepEqual(facts.days[3], { day: "Thu, Dec 24", calories: 640, counted: false });
  // Nothing logged is unknown, not 0.
  assert.deepEqual(facts.days[6], { day: "Sun, Dec 27", calories: null, counted: false });
});

test("averages come with the target, the usual and the change", () => {
  assert.deepEqual(facts.averages.map((row) => row.name), ["Calories", "Net carbs"]);
  assert.deepEqual(facts.averages[0], {
    name: "Calories", unit: "kcal", average: 2250, usual: 1800, change_percent: 25, target: 2000, percent_of_target: 112,
  });
  assert.deepEqual(facts.compared_with, { finished_days: 11, days_left_out: 10 });
});

test("over a limit is worst first, with the foods behind it", () => {
  assert.deepEqual(facts.over_limit.map((row) => [row.name, row.percent_of_limit]), [["Saturated Fat", 192], ["Sodium", 180]]);
  assert.deepEqual(facts.over_limit[1].main_foods[0], { name: "Canned tomato soup", times_logged: 1, percent_of_week: 15 });
});

test("a low nutrient needs enough foods with a number", () => {
  assert.deepEqual(facts.low.map((row) => row.name), ["Magnesium", "Potassium"]);
  assert.deepEqual(facts.cannot_tell, ["Thiamin (B1)", "Vitamin D"]);
  assert.ok(!JSON.stringify(facts).includes("Choline"), "a nutrient with no data at all isn't mentioned");
});

test("what stands out matches the app's Nutrients screen", () => {
  const app = standouts(data.nutrients.map((row, index) => ({
    nutrient_id: row.id, name: row.name, unit: row.unit, category: "general", sort_order: index, avg_per_day: row.average,
    entries_with_data: row.with_data, entries_total: row.entries, target_min: row.min, target_max: row.max,
  })));
  const names = (rows: { name: string }[]) => rows.map((row) => row.name);
  assert.deepEqual(names(facts.over_limit), names(app.over));
  assert.deepEqual(names(facts.low), names(app.low));
  assert.deepEqual(facts.cannot_tell, names(app.unsure));
});

test("a change needs nearly every food to have a number both times", () => {
  const potassium = facts.low.find((row) => row.name === "Potassium")!;
  assert.equal(potassium.percent_of_foods_known, 80);
  assert.equal(potassium.usual, null);
  assert.equal(potassium.change_percent, null);
  assert.equal(facts.over_limit[1].change_percent, 25);
  const sodium = data.nutrients.map((row) => (row.id === 1093 ? { ...row, before_with_data: 8 } : row));
  assert.equal(weekFacts("2026-12-21", { ...data, nutrients: sodium }).over_limit[1].change_percent, null);
});

test("with too few finished days before, there's nothing to compare with", () => {
  const alone = weekFacts("2026-12-21", { ...data, before: { logged: 9, finished: 4 } });
  assert.equal(alone.compared_with, null);
  assert.equal(alone.averages[0].usual, null);
  assert.equal(alone.averages[0].change_percent, null);
});

const review = {
  headline: "Sodium ran at 180% of its limit",
  points: ["Calories averaged 2,250 over 4 finished days, against a target of 2,000.", "The turkey sandwich gave 12% of the week's sodium."],
  suggestion: "Try the potassium in a potato at home on one of the sandwich days.",
};

test("a review with only the facts' numbers passes", () => {
  assert.deepEqual(reviewProblems(review, facts), []);
});

test("a number that isn't in the facts is refused", () => {
  const problems = (change: object) => reviewProblems({ ...review, ...change }, facts).join("; ");
  assert.match(problems({ headline: "Sodium was about 4,500 mg" }), /headline says 4500, which isn't in the facts/);
  // Worked out by Claude: 2,250 less 2,000.
  assert.match(problems({ points: ["You ate 250 over target.", "Fine."] }), /point 1 says 250/);
  assert.match(problems({ suggestion: "Aim for 2300.5 mg." }), /2300\.5/);
});

test("a nutrient that can't be judged is refused", () => {
  assert.match(reviewProblems({ ...review, suggestion: "Get more vitamin D." }, facts).join(), /mentions Vitamin D/);
  assert.match(reviewProblems({ ...review, suggestion: "Get more thiamin." }, facts).join(), /mentions Thiamin/);
});

test("the shape, length and plain text are checked", () => {
  assert.match(reviewProblems({ headline: "x" }, facts).join(), /needs headline/);
  assert.match(reviewProblems({ ...review, points: ["Only one."] }, facts).join(), /2 to 4 points, not 1/);
  assert.match(reviewProblems({ ...review, headline: "a".repeat(101) }, facts).join(), /101 characters/);
  assert.match(reviewProblems({ ...review, headline: "**Salty**" }, facts).join(), /no formatting/);
  assert.match(reviewProblems({ ...review, suggestion: " " }, facts).join(), /suggestion is empty/);
});
