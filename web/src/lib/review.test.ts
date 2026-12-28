import { beforeEach, expect, test, vi } from "vitest";
import { averagesNote, comparedNote, isNew, markSeen } from "./review";
import type { WeekFacts, WeeklyReview } from "./types";

const facts = (counted: boolean[], compared: WeekFacts["compared_with"] = null): WeekFacts => ({
  finished_days: counted.filter(Boolean).length,
  days: counted.map((value, index) => ({ day: `${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][index]}, Dec ${21 + index}`, calories: null, counted: value })),
  compared_with: compared,
  averages: [],
});
const review = { id: "a", created_at: "2026-12-28T18:01:00Z" } as WeeklyReview;

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value) });
});

test("the note says how many days count and which don't", () => {
  expect(averagesNote(facts([true, true, true, false, true, false, false]))).toBe("Averages over 4 finished days. Left out: Thu, Sat and Sun.");
  expect(averagesNote(facts([true, true, true, true, true, true, false]))).toBe("Averages over 6 finished days. Left out: Sun.");
  expect(averagesNote(facts(Array(7).fill(true)))).toBe("Averages over 7 finished days.");
  expect(comparedNote(facts([], { finished_days: 11, days_left_out: 10 }))).toBe(" Usual is 11 finished days from the 4 weeks before.");
  expect(comparedNote(facts([]))).toBe("");
});

test("a review is new until it's opened, or a week old", () => {
  const monday = Date.parse("2026-12-28T20:00:00Z");
  expect(isNew(review, monday)).toBe(true);
  expect(isNew(review, monday + 8 * 86_400_000)).toBe(false);
  markSeen(review);
  expect(isNew(review, monday)).toBe(false);
  expect(isNew({ ...review, id: "b" }, monday)).toBe(true);
});
