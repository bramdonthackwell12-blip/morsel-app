// Diary dates are plain YYYY-MM-DD strings in the phone's own time zone. Arithmetic goes
// through UTC, so daylight saving can never shift a date by a day.
import type { Bucket } from "./types";

const DAY_MS = 86_400_000;

function toUtc(date: string): number {
  const [year, month, day] = date.split("-").map(Number);
  return Date.UTC(year, month - 1, day);
}

function fromUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function deviceTz(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function localDate(now: Date = new Date(), tz: string = deviceTz()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(now);
}

export function localTime(now: Date = new Date(), tz: string = deviceTz()): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(now);
}

export function addDays(date: string, days: number): string {
  return fromUtc(toUtc(date) + days * DAY_MS);
}

// "Dec 21 to 27", or "Dec 28 to Jan 3".
export function weekRange(start: string, end: string): string {
  const show = (date: string, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(new Date(toUtc(date)));
  const sameMonth = start.slice(0, 7) === end.slice(0, 7);
  return `${show(start, { month: "short", day: "numeric" })} to ${show(end, sameMonth ? { day: "numeric" } : { month: "short", day: "numeric" })}`;
}

// The diary day starts at 4 am, not midnight, so a late-night snack counts toward the day
// you're still awake in. `ingest` applies the same rule to Shortcut entries.
export const DAY_START_HOUR = 4;

// The diary day it is now. Before 4 am by the clock, that's still the day before.
export function diaryDate(now: Date = new Date(), tz: string = deviceTz()): string {
  const date = localDate(now, tz);
  const hour = Number(localTime(now, tz).slice(0, 2));
  return hour < DAY_START_HOUR ? addDays(date, -1) : date;
}

export function addMonths(date: string, months: number): string {
  const [year, month] = date.split("-").map(Number);
  return fromUtc(Date.UTC(year, month - 1 + months, 1));
}

// The first day of the period a date falls in. Weeks start on Monday, as the database's do.
export function bucketStart(bucket: Bucket, date: string): string {
  switch (bucket) {
    case "day":
      return date;
    case "week":
      return addDays(date, -((new Date(toUtc(date)).getUTCDay() + 6) % 7));
    case "month":
      return `${date.slice(0, 7)}-01`;
    case "year":
      return `${date.slice(0, 4)}-01-01`;
  }
}

function nextBucket(bucket: Bucket, start: string): string {
  switch (bucket) {
    case "day":
      return addDays(start, 1);
    case "week":
      return addDays(start, 7);
    case "month":
      return addMonths(start, 1);
    case "year":
      return `${Number(start.slice(0, 4)) + 1}-01-01`;
  }
}

// Every period from one date to another, including those with nothing logged, so a chart
// can leave a gap for them instead of closing it up.
export function bucketsBetween(bucket: Bucket, first: string, last: string): string[] {
  const end = bucketStart(bucket, last);
  const buckets: string[] = [];
  for (let at = bucketStart(bucket, first); at <= end; at = nextBucket(bucket, at)) buckets.push(at);
  return buckets;
}

// The windows behind the Day, Week, Month and Year views.
export function rangeFor(bucket: Bucket, today: string): { start: string; end: string } {
  const [year] = today.split("-").map(Number);
  switch (bucket) {
    case "day":
      return { start: addDays(today, -13), end: today };
    case "week":
      // Twelve calendar weeks ending with this one, so the first bar is a whole week.
      return { start: addDays(bucketStart("week", today), -7 * 11), end: today };
    case "month":
      return { start: addMonths(today, -11), end: today };
    case "year":
      return { start: `${year - 4}-01-01`, end: today };
  }
}

const utcFormat = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options });

export function bucketLabel(bucket: Bucket, date: string): string {
  const ms = toUtc(date);
  switch (bucket) {
    case "day":
      return utcFormat({ weekday: "narrow" }).format(ms);
    case "week":
      return utcFormat({ month: "numeric", day: "numeric" }).format(ms);
    case "month":
      return utcFormat({ month: "short" }).format(ms);
    case "year":
      return date.slice(0, 4);
  }
}

export function fullLabel(bucket: Bucket, date: string): string {
  const ms = toUtc(date);
  switch (bucket) {
    case "day":
      return utcFormat({ weekday: "short", month: "short", day: "numeric" }).format(ms);
    case "week":
      return `Week of ${utcFormat({ month: "short", day: "numeric" }).format(ms)}`;
    case "month":
      return utcFormat({ month: "long", year: "numeric" }).format(ms);
    case "year":
      return date.slice(0, 4);
  }
}

export function dayHeading(date: string, today: string): string {
  if (date === today) return "Today";
  if (date === addDays(today, -1)) return "Yesterday";
  if (date.slice(0, 4) !== today.slice(0, 4)) {
    return utcFormat({ weekday: "short", month: "short", day: "numeric", year: "numeric" }).format(toUtc(date));
  }
  return utcFormat({ weekday: "long", month: "short", day: "numeric" }).format(toUtc(date));
}
