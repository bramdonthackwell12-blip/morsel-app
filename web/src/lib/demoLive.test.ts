import { expect, test } from "vitest";
import { addDays } from "./dates";
import { demoDay } from "./demoLive";
import { readMeal } from "./demoReader";

const read = (text: string) => readMeal(text).foods.map((food) => [food.name, food.quantity, food.nutrients[1008]]);

test("reads several foods, each with its own count", () => {
  expect(read("Two eggs, a slice of sourdough toast with butter, and a black coffee")).toEqual([
    ["Scrambled eggs", "2 eggs", 182], ["Sourdough toast", "1 slice", 137], ["Butter", "1 tbsp", 102], ["Black coffee", "1 cup", 2],
  ]);
  expect(read("eggs\ntoast\n2 beers")).toEqual([["Scrambled eggs", "1 egg", 91], ["Sourdough toast", "1 slice", 137], ["Lager beer", "2 cans", 306]]);
});

test("reads amounts the ways people say them", () => {
  const rice = [["1/2 cup of rice", "½ cup", 102.5], ["1.5 cups rice", "1½ cups", 307.5], ["1 1/2 cups rice", "1½ cups", 307.5], ["1½ cups of rice", "1½ cups", 307.5],
    [".5 cup rice", "½ cup", 102.5], ["one and a half cups of rice", "1½ cups", 307.5], ["half a cup of rice", "½ cup", 102.5], ["2 cups of rice", "2 cups", 410]];
  for (const [text, quantity, kcal] of rice) expect(read(text as string), text as string).toEqual([["White rice, cooked", quantity, kcal]]);
  const eggs = [["a dozen eggs", 12], ["half a dozen eggs", 6], ["two dozen eggs", 24], ["a couple of eggs", 2], ["seven eggs", 7]];
  for (const [text, count] of eggs) expect(read(text as string), text as string).toEqual([["Scrambled eggs", `${count} eggs`, Math.round(91 * (count as number) * 10) / 10]]);
  expect(read("last night's pizza, three slices")).toEqual([["Cheese pizza", "3 slices", 855]]);
});

test("a weight is a weight, not a count", () => {
  expect(read("100 g chicken")).toEqual([["Grilled chicken breast", "100 g", 165]]);
  expect(read("8 oz salmon and rice")).toEqual([["Grilled salmon", "8 oz", 467.2], ["White rice, cooked", "1 cup", 205]]);
  expect(read("chicken, 200g")).toEqual([["Grilled chicken breast", "200 g", 330]]);
});

test("leaves out what wasn't eaten", () => {
  expect(read("0 eggs")).toEqual([]);
  expect(read("coffee without butter")).toEqual([["Black coffee", "1 cup", 2]]);
  expect(read("toast, no butter")).toEqual([["Sourdough toast", "1 slice", 137]]);
});

test("names what it doesn't know, so the demo can say so", () => {
  expect(readMeal("my grandmother's lasagna")).toMatchObject({ foods: [], skipped: ["my grandmother's lasagna"] });
  expect(readMeal("sushi and a banana").skipped).toEqual(["sushi"]);
  expect(readMeal("Grilled salmon, a cup of rice and broccoli for dinner").skipped).toEqual([]);
  expect(readMeal("").skipped).toEqual([]);
});

test("says where each food was typed", () => {
  const text = "Half an avocado, no toast, and Greek yogurt";
  expect(readMeal(text).foods.map(({ from, to }) => text.slice(from, to))).toEqual(["avocado", "yogurt"]);
});

test("in the made-up history, the same amount of a food always has the same numbers", () => {
  const seen = new Map<string, number | null>();
  const days = Array.from({ length: 365 }, (_, index) => demoDay(addDays("2026-01-01", index), "2027-01-15"));
  for (const food of days.flat().flatMap((meal) => meal.foods)) {
    const key = `${food.name}, ${food.quantity}`;
    expect(food.nutrients[1008], key).toBe(seen.get(key) ?? food.nutrients[1008]);
    seen.set(key, food.nutrients[1008]);
  }
  expect(seen.size).toBeGreaterThan(15);
});
