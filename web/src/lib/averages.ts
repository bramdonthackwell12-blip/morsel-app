import type { RangeRow } from "./types";

type Field = "kcal" | "protein_g" | "carbs_g" | "fat_g";

export interface RangeSummary {
  // True when the average covers finished days only. False means none are, so it falls back to
  // every logged day.
  finished: boolean;
  days: number;
  // Logged days the average leaves out: today, and days that look half logged.
  leftOut: number;
  average(field: Field): number | null;
}

// Each row is already an average per day, over its finished days or, with none, its logged
// ones. This weights the rows by those days, and drops unfinished rows when there's a choice.
export function summarize(rows: RangeRow[]): RangeSummary {
  const sum = (pick: (row: RangeRow) => number, from = rows) => from.reduce((total, row) => total + pick(row), 0);
  const finishedDays = sum((row) => row.finished_days);
  const loggedDays = sum((row) => row.logged_days);
  const finished = finishedDays > 0;
  const weight = (row: RangeRow) => (finished ? row.finished_days : row.logged_days);

  return {
    finished,
    days: finished ? finishedDays : loggedDays,
    leftOut: finished ? loggedDays - finishedDays : 0,
    average(field) {
      const known = rows.filter((row) => row[field] !== null && weight(row) > 0);
      const days = sum(weight, known);
      return days === 0 ? null : sum((row) => Number(row[field]) * weight(row), known) / days;
    },
  };
}

const days = (count: number) => `day${count === 1 ? "" : "s"}`;

// Says which days an average covers, so a low one can't pass for eating less.
export function coverage({ finished, days: count, leftOut }: Omit<RangeSummary, "average">): { over: string; note: string | null } {
  if (!finished) {
    return {
      over: `over ${count} logged ${days(count)}`,
      note: "None look finished, so this may read low.",
    };
  }
  return {
    over: `over ${count} finished ${days(count)}`,
    note: leftOut > 0 ? `${leftOut} unfinished ${days(leftOut)} ${leftOut === 1 ? "is" : "are"} left out.` : null,
  };
}

// For one bar: whether its days are finished, in words.
export function rowStatus(bucket: string, row: Pick<RangeRow, "logged_days" | "finished_days"> | undefined): string | null {
  if (!row || row.finished_days === row.logged_days) return null;
  if (bucket === "day") return "Unfinished";
  if (row.finished_days === 0) return "No finished days";
  return `${row.finished_days} of ${row.logged_days} days finished`;
}
