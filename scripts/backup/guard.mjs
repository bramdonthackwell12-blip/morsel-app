// Safety checks and retention for Morsel's nightly backup. backup.yml runs it as
//
//   node scripts/backup/guard.mjs --dump <new-dump-dir> --into <backup-repo>/dumps --date YYYY-MM-DD [--force]
//
// It refuses a dump that is empty, or that shrank sharply since the last one. Otherwise
// it moves the new dump into place and deletes the dumps the retention rule no longer
// keeps. A refused dump changes nothing, so the good ones stay. --force skips the shrink
// and pruning checks, for a night when a big change is expected. It never skips the
// empty checks.
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const KEEP = { daily: 7, weekly: 4, monthly: 12 };
export const MAX_SHRINK = 0.2; // public.sql may lose at most 20% of its bytes
export const MAX_DROP = 0.1; // a count may fall by at most 10%...
export const DROP_FLOOR = 5; // ...or 5 rows, whichever is more
export const MAX_PRUNED = 4; // one run never removes more dumps than this
export const FILES = ["pre.sql", "auth.sql", "public.sql", "post.sql", "checks.sql", "checks.txt", "info.txt", "SHA256SUMS"];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** checks.txt lines are kind|name|value. Returns a Map of "kind|name" to the value. */
export function parseChecks(text) {
  const checks = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const at = line.lastIndexOf("|");
    checks.set(line.slice(0, at), line.slice(at + 1));
  }
  return checks;
}

/** Problems that make a dump unfit to keep, whatever came before it. */
export function emptyProblems(dump) {
  const problems = [];
  for (const file of FILES) {
    if (!(dump.sizes[file] > 0)) problems.push(`${file} is missing or empty`);
  }
  if (!dump.has.foodEntries) problems.push("public.sql has no food_entries data");
  if (!dump.has.users) problems.push("auth.sql has no auth.users data");
  if (!(Number(dump.checks.get("check|food_entries")) > 0)) problems.push("the check list counts no food entries");
  if (!(Number(dump.checks.get("auth|users")) > 0)) problems.push("the check list counts no users");
  return problems;
}

/** Problems with how far a dump fell compared with the one before it. */
export function shrinkProblems(previous, next) {
  const problems = [];
  const before = previous.sizes["public.sql"];
  const after = next.sizes["public.sql"];
  if (before > 0 && after < before * (1 - MAX_SHRINK)) {
    problems.push(`public.sql shrank from ${before} to ${after} bytes`);
  }
  for (const [key, was] of previous.checks) {
    const now = next.checks.get(key);
    if (now === undefined) {
      problems.push(`${key} is in the last dump but not this one`);
      continue;
    }
    const a = Number(was);
    const b = Number(now);
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    const allowed = key === "check|kcal_not_voided" ? a * MAX_DROP : Math.max(DROP_FLOOR, a * MAX_DROP);
    if (a - b > allowed) problems.push(`${key} fell from ${was} to ${now}`);
  }
  return problems;
}

/** ISO week of a YYYY-MM-DD date, such as 2026-W50. */
export function isoWeek(date) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/**
 * The dates to keep: the newest `daily` days, plus the newest dump in each of the newest
 * `weekly` weeks and `monthly` months that have one.
 */
export function keepSet(dates, keep = KEEP) {
  const newest = [...new Set(dates)].filter((d) => DATE.test(d)).sort().reverse();
  const kept = new Set(newest.slice(0, keep.daily));
  const newestPer = (bucket, count) => {
    const seen = new Set();
    for (const d of newest) {
      const b = bucket(d);
      if (seen.has(b)) continue;
      if (seen.size === count) break;
      seen.add(b);
      kept.add(d);
    }
  };
  newestPer(isoWeek, keep.weekly);
  newestPer((d) => d.slice(0, 7), keep.monthly);
  return kept;
}

/** Reads what the checks need from a dump folder. */
export function readDump(dir) {
  const path = (file) => join(dir, file);
  const read = (file) => (existsSync(path(file)) ? readFileSync(path(file), "utf8") : "");
  return {
    sizes: Object.fromEntries(FILES.map((f) => [f, existsSync(path(f)) ? statSync(path(f)).size : 0])),
    checks: parseChecks(read("checks.txt")),
    has: {
      foodEntries: read("public.sql").includes('COPY "public"."food_entries"'),
      users: read("auth.sql").includes('COPY "auth"."users"'),
    },
  };
}

function main() {
  const { values } = parseArgs({
    options: {
      dump: { type: "string" },
      into: { type: "string" },
      date: { type: "string" },
      force: { type: "boolean", default: false },
    },
  });
  const { dump, into, date, force } = values;
  if (!dump || !into || !date || !DATE.test(date)) {
    console.error("usage: guard.mjs --dump <dir> --into <dir> --date YYYY-MM-DD [--force]");
    process.exit(2);
  }

  mkdirSync(into, { recursive: true });
  const existing = readdirSync(into).filter((d) => DATE.test(d)).sort();
  const next = readDump(dump);
  const problems = emptyProblems(next);
  const previous = existing.at(-1);
  if (previous && !force) problems.push(...shrinkProblems(readDump(join(into, previous)), next));

  const kept = keepSet([...existing, date]);
  const pruned = existing.filter((d) => !kept.has(d));
  if (pruned.length > MAX_PRUNED && !force) {
    problems.push(`retention would delete ${pruned.length} dumps at once (${pruned.join(", ")})`);
  }

  if (problems.length) {
    for (const p of problems) console.log(`::error::${p}`);
    console.log(
      `Refused this dump${previous ? `, compared with ${previous}` : ""}. Nothing was saved or deleted. ` +
        "If the change is expected, run the Backup workflow by hand with force ticked.",
    );
    process.exit(1);
  }

  rmSync(join(into, date), { recursive: true, force: true });
  cpSync(dump, join(into, date), { recursive: true });
  for (const d of pruned) rmSync(join(into, d), { recursive: true });

  const lines = [
    `### Backup ${date}`,
    "",
    `Kept ${kept.size} dumps. ${pruned.length ? `Removed ${pruned.join(", ")}.` : "Removed none."}`,
    "",
    "| Check | Value |",
    "|---|---|",
    ...[...next.checks].filter(([k]) => !k.startsWith("table|")).map(([k, v]) => `| ${k} | ${v} |`),
  ];
  console.log(lines.join("\n"));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join("\n")}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();
