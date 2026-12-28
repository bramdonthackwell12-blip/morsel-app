import { expect, test } from "vitest";
import { coverage, rowStatus, summarize } from "./averages";
import type { RangeRow } from "./types";

const row = (logged_days: number, finished_days: number, kcal: number | null): RangeRow => ({
  bucket: "2026-12-01", logged_days, finished_days, kcal,
  protein_g: null, carbs_g: null, fat_g: null, fiber_g: null, kcal_burned: null,
});

test("an unfinished day doesn't drag the average down", () => {
  const summary = summarize([row(1, 1, 2000), row(1, 0, 300), row(1, 1, 2200)]);
  expect(summary.average("kcal")).toBe(2100);
  expect(coverage(summary)).toEqual({ over: "over 2 finished days", note: "1 unfinished day is left out." });
});

test("longer periods are weighted by their finished days", () => {
  // Three finished days at 2,000 and one at 1,000. The week with none is left out.
  const summary = summarize([row(7, 3, 2000), row(5, 1, 1000), row(4, 0, 400)]);
  expect(summary.average("kcal")).toBe(1750);
  expect(summary.days).toBe(4);
  expect(coverage(summary).note).toBe("12 unfinished days are left out.");
});

test("with no finished day, it averages every logged day and says so", () => {
  const summary = summarize([row(1, 0, 1000), row(1, 0, 2000)]);
  expect(summary.average("kcal")).toBe(1500);
  expect(coverage(summary)).toEqual({
    over: "over 2 logged days", note: "None look finished, so this may read low.",
  });
});

test("an unknown amount stays unknown", () => {
  expect(summarize([row(1, 1, null)]).average("kcal")).toBeNull();
  expect(summarize([]).average("kcal")).toBeNull();
  // It isn't counted as zero beside a known one.
  expect(summarize([row(1, 1, null), row(1, 1, 1800)]).average("kcal")).toBe(1800);
});

test("a bar says when its days aren't finished", () => {
  expect(rowStatus("day", { logged_days: 1, finished_days: 0 })).toBe("Unfinished");
  expect(rowStatus("day", { logged_days: 1, finished_days: 1 })).toBeNull();
  expect(rowStatus("week", { logged_days: 6, finished_days: 4 })).toBe("4 of 6 days finished");
  expect(rowStatus("week", { logged_days: 6, finished_days: 0 })).toBe("No finished days");
  expect(rowStatus("week", undefined)).toBeNull();
});
