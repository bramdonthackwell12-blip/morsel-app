import { strict as assert } from "node:assert";
import { test } from "node:test";
import { emptyProblems, FILES, isoWeek, keepSet, MAX_PRUNED, parseChecks, shrinkProblems } from "./guard.mjs";

const day = (n) => new Date(Date.UTC(2026, 0, 1) + n * 86400000).toISOString().slice(0, 10);

const CHECKS = [
  "auth|identities|1",
  "auth|users|1",
  "check|food_entries|331",
  "check|kcal_not_voided|512345.67",
  "check|targets|8",
  "table|api_tokens|2",
].join("\n");

function dump({ bytes = 1_000_000, checks = CHECKS, has = { foodEntries: true, users: true } } = {}) {
  return {
    sizes: Object.fromEntries(FILES.map((f) => [f, f === "public.sql" ? bytes : 100])),
    checks: parseChecks(checks),
    has,
  };
}

test("isoWeek follows ISO 8601 at year edges", () => {
  assert.equal(isoWeek("2026-12-14"), "2026-W51"); // Monday
  assert.equal(isoWeek("2026-12-13"), "2026-W50"); // Sunday ends the week
  assert.equal(isoWeek("2027-01-01"), "2026-W53"); // 2026 has 53 ISO weeks
  assert.equal(isoWeek("2027-01-04"), "2027-W01");
  assert.equal(isoWeek("2024-12-30"), "2025-W01");
});

test("keeps everything while there are only a few dumps", () => {
  const dates = [day(0), day(1), day(2)];
  assert.deepEqual([...keepSet(dates)].sort(), dates);
});

test("keeps 7 daily, 4 weekly and 12 monthly after two years of nightly dumps", () => {
  const dates = Array.from({ length: 730 }, (_, i) => day(i));
  const kept = [...keepSet(dates)].sort();
  const newest = dates.at(-1);
  assert.ok(kept.includes(newest));
  for (const d of dates.slice(-7)) assert.ok(kept.includes(d), `daily ${d}`);
  assert.equal(new Set(kept.map((d) => d.slice(0, 7))).size, 12);
  assert.equal(new Set(kept.map(isoWeek)).size >= 4, true);
  assert.ok(kept.length <= 7 + 4 + 12);
  // The oldest kept dump is about a year old, not two.
  assert.ok(kept[0] > day(730 - 370));
});

test("one nightly run never prunes more than the cap", () => {
  let kept = new Set();
  for (let i = 0; i < 800; i++) {
    const next = keepSet([...kept, day(i)]);
    const pruned = [...kept].filter((d) => !next.has(d));
    assert.ok(pruned.length <= MAX_PRUNED, `day ${day(i)} pruned ${pruned.length}`);
    kept = next;
  }
});

test("a rerun on the same day replaces that day's dump", () => {
  const dates = [day(0), day(1), day(1)];
  assert.deepEqual([...keepSet(dates)].sort(), [day(0), day(1)]);
});

test("a normal dump passes", () => {
  assert.deepEqual(emptyProblems(dump()), []);
  assert.deepEqual(shrinkProblems(dump(), dump({ bytes: 1_010_000 })), []);
});

test("an empty dump fails", () => {
  const empty = dump({ bytes: 0, checks: "check|food_entries|0\nauth|users|0", has: { foodEntries: false, users: false } });
  const problems = emptyProblems(empty);
  assert.ok(problems.some((p) => p.includes("public.sql is missing or empty")));
  assert.ok(problems.some((p) => p.includes("no food_entries data")));
  assert.ok(problems.some((p) => p.includes("no users")));
});

test("a sharp shrink in bytes fails, a small one passes", () => {
  assert.equal(shrinkProblems(dump(), dump({ bytes: 850_000 })).length, 0);
  assert.match(shrinkProblems(dump(), dump({ bytes: 700_000 }))[0], /shrank/);
});

test("losing rows fails past 10% or 5 rows, whichever is more", () => {
  const fewer = (n) => CHECKS.replace("check|food_entries|331", `check|food_entries|${n}`);
  assert.equal(shrinkProblems(dump(), dump({ checks: fewer(300) })).length, 0); // 31 of 331 is under 10%
  assert.match(shrinkProblems(dump(), dump({ checks: fewer(290) }))[0], /food_entries fell/);
  // A small table may lose a few rows: targets 8 -> 4 is under the 5-row floor.
  assert.equal(shrinkProblems(dump(), dump({ checks: CHECKS.replace("targets|8", "targets|4") })).length, 0);
});

test("a big kcal drop fails", () => {
  const checks = CHECKS.replace("512345.67", "400000");
  assert.match(shrinkProblems(dump(), dump({ checks }))[0], /kcal_not_voided fell/);
});

test("a table that disappears fails", () => {
  const checks = CHECKS.replace("table|api_tokens|2", "");
  assert.match(shrinkProblems(dump(), dump({ checks }))[0], /api_tokens is in the last dump/);
});
