import { describe, expect, test } from "vitest";
import { addDays, addMonths, bucketLabel, bucketsBetween, bucketStart, dayHeading, diaryDate, localDate, localTime, rangeFor, weekRange } from "./dates";

describe("localDate", () => {
  test("uses the phone's time zone, not UTC", () => {
    const lateEvening = new Date("2026-11-03T06:30:00Z");
    expect(localDate(lateEvening, "America/Los_Angeles")).toBe("2026-11-02");
    expect(localDate(lateEvening, "UTC")).toBe("2026-11-03");
  });

  test("midnight belongs to the new calendar day", () => {
    expect(localTime(new Date("2026-11-03T08:00:00Z"), "America/Los_Angeles")).toBe("00:00:00");
    expect(localDate(new Date("2026-11-03T08:00:00Z"), "America/Los_Angeles")).toBe("2026-11-03");
  });
});

describe("diaryDate", () => {
  const la = "America/Los_Angeles";

  test("a late-night snack counts toward the day before, until 4 am", () => {
    expect(diaryDate(new Date("2026-11-03T08:00:00Z"), la)).toBe("2026-11-02"); // 00:00
    expect(diaryDate(new Date("2026-11-03T09:30:00Z"), la)).toBe("2026-11-02"); // 01:30
    expect(diaryDate(new Date("2026-11-03T11:59:59Z"), la)).toBe("2026-11-02"); // 03:59:59
  });

  test("4 am starts the new day", () => {
    expect(diaryDate(new Date("2026-11-03T12:00:00Z"), la)).toBe("2026-11-03"); // 04:00
    expect(diaryDate(new Date("2026-11-04T07:59:00Z"), la)).toBe("2026-11-03"); // 23:59
  });

  test("goes back across month and year ends", () => {
    expect(diaryDate(new Date("2026-12-01T09:00:00Z"), la)).toBe("2026-11-30"); // 01:00
    expect(diaryDate(new Date("2027-01-01T10:00:00Z"), la)).toBe("2026-12-31"); // 02:00
  });

  test("goes by the clock on the night daylight saving ends", () => {
    // 1 November 2026: 2 am PDT falls back to 1 am PST. 3:30 am PST is still before 4.
    expect(diaryDate(new Date("2026-11-01T11:30:00Z"), la)).toBe("2026-10-31");
    expect(diaryDate(new Date("2026-11-01T12:00:00Z"), la)).toBe("2026-11-01");
  });
});

describe("addDays", () => {
  test("crosses month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  test("handles leap days", () => {
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  });

  test("isn't shifted by daylight saving", () => {
    expect(addDays("2026-03-07", 1)).toBe("2026-03-08");
    expect(addDays("2026-03-08", 1)).toBe("2026-03-09");
    expect(addDays("2026-11-01", 1)).toBe("2026-11-02");
  });
});

describe("addMonths", () => {
  test("lands on the first of the month, even from the 31st", () => {
    expect(addMonths("2026-12-31", -10)).toBe("2026-02-01");
  });
});

describe("rangeFor", () => {
  test("day covers 14 days", () => {
    expect(rangeFor("day", "2026-11-14")).toEqual({ start: "2026-11-01", end: "2026-11-14" });
  });

  test("week covers 12 whole calendar weeks, starting on a Monday", () => {
    const { start, end } = rangeFor("week", "2026-11-14");
    expect(start).toBe("2026-08-24");
    expect(bucketsBetween("week", start, end)).toHaveLength(12);
  });

  test("month covers 12 months from a whole month", () => {
    expect(rangeFor("month", "2026-11-14").start).toBe("2025-12-01");
  });

  test("year covers 5 calendar years", () => {
    expect(rangeFor("year", "2026-11-14").start).toBe("2022-01-01");
  });
});

describe("bucketsBetween", () => {
  test("days include the ones with nothing logged", () => {
    expect(bucketsBetween("day", "2026-10-30", "2026-11-02")).toEqual([
      "2026-10-30", "2026-10-31", "2026-11-01", "2026-11-02",
    ]);
  });

  test("weeks start on Monday, like the database's", () => {
    expect(bucketStart("week", "2026-11-08")).toBe("2026-11-02");
    expect(bucketStart("week", "2026-11-09")).toBe("2026-11-09");
    expect(bucketsBetween("week", "2026-10-28", "2026-11-09")).toEqual([
      "2026-10-26", "2026-11-02", "2026-11-09",
    ]);
  });

  test("months and years cross a year end", () => {
    expect(bucketsBetween("month", "2025-11-17", "2026-02-03")).toEqual([
      "2025-11-01", "2025-12-01", "2026-01-01", "2026-02-01",
    ]);
    expect(bucketsBetween("year", "2024-06-01", "2026-11-09")).toEqual([
      "2024-01-01", "2025-01-01", "2026-01-01",
    ]);
  });

  test("a single period is just itself", () => {
    expect(bucketsBetween("day", "2026-11-09", "2026-11-09")).toEqual(["2026-11-09"]);
  });
});

describe("labels", () => {
  test("bucket labels don't shift a day in any zone", () => {
    expect(bucketLabel("month", "2026-11-01")).toBe("Nov");
    expect(bucketLabel("week", "2026-11-02")).toBe("11/2");
    expect(bucketLabel("year", "2026-01-01")).toBe("2026");
  });

  test("day headings are relative near today", () => {
    expect(dayHeading("2026-11-02", "2026-11-02")).toBe("Today");
    expect(dayHeading("2026-11-01", "2026-11-02")).toBe("Yesterday");
    expect(dayHeading("2026-10-30", "2026-11-02")).toBe("Friday, Oct 30");
    expect(dayHeading("2025-10-30", "2026-11-02")).toBe("Thu, Oct 30, 2025");
    // Yesterday stays Yesterday across New Year.
    expect(dayHeading("2026-12-31", "2027-01-01")).toBe("Yesterday");
  });
});

test("a week is named by its first and last day", () => {
  expect(weekRange("2026-12-21", "2026-12-27")).toBe("Dec 21 to 27");
  expect(weekRange("2026-12-28", "2027-01-03")).toBe("Dec 28 to Jan 3");
});
