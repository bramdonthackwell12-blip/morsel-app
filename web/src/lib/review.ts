import type { WeekFacts, WeeklyReview } from "./types";

const SEEN = "morsel.reviewSeen";
const NEW_FOR_MS = 7 * 86_400_000;

// New until it's opened, and never for longer than a week.
export const isNew = (review: WeeklyReview, now = Date.now()): boolean =>
  localStorage.getItem(SEEN) !== review.id && now - Date.parse(review.created_at) < NEW_FOR_MS;

export const markSeen = (review: WeeklyReview): void => localStorage.setItem(SEEN, review.id);

const plural = (count: number) => `${count} finished day${count === 1 ? "" : "s"}`;
const joined = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

// "Averages over 4 finished days. Left out: Thu, Sat and Sun."
export function averagesNote({ finished_days: finished, days }: WeekFacts): string {
  const out = days.filter((day) => !day.counted).map((day) => day.day.split(",")[0]);
  return `Averages over ${plural(finished)}.${out.length > 0 ? ` Left out: ${joined(out)}.` : ""}`;
}

export const comparedNote = ({ compared_with: compared }: WeekFacts): string =>
  compared ? ` Usual is ${plural(compared.finished_days)} from the 4 weeks before.` : "";
