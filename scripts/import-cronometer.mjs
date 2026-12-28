#!/usr/bin/env node
// Imports a Cronometer export into Morsel. Put dailysummary.csv and servings.csv in one folder,
// then run: node scripts/import-cronometer.mjs [folder] [--dry-run]
// The import token is read from data/secrets/import-token.txt and never printed. It's made for
// one import and expires within the hour.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildImport } from "./cronometer.mjs";

const { supabaseUrl } = JSON.parse(readFileSync(new URL("../morsel.config.json", import.meta.url), "utf8"));
const ENDPOINT = `${supabaseUrl}/functions/v1/import`;
const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const folder = args.find((a) => !a.startsWith("--")) ?? "data/cronometer";

const read = (name) => {
  const path = join(folder, name);
  return existsSync(path) ? readFileSync(path, "utf8") : null;
};
const daily = read("dailysummary.csv");
if (!daily) {
  console.error(`No dailysummary.csv in ${folder}`);
  process.exit(1);
}

const payload = buildImport(daily, read("servings.csv"));
const { days, servings } = payload;
const kcal = days.reduce((sum, d) => sum + (d.nutrients["1008"] ?? 0), 0);
console.log(`${days.length} days, ${days[0]?.date} to ${days.at(-1)?.date}, ${servings ? `${servings.length} foods` : "no servings.csv, so food lists stay as they are"}`);
console.log(`average ${Math.round(kcal / days.length)} kcal a day`);

if (dryRun) process.exit(0);

const token = readFileSync("data/secrets/import-token.txt", "utf8").trim();
const res = await fetch(ENDPOINT, {
  method: "POST",
  headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
  body: JSON.stringify(payload),
});
const result = await res.json().catch(() => null);
if (!res.ok) {
  console.error(`Import failed with ${res.status}: ${result?.error ?? "no details"}`);
  process.exit(1);
}
console.log(`imported ${result.imported_days} days and ${result.servings} foods`);
if (result.kept_days.length) {
  console.log(`kept as logged in Morsel: ${result.kept_days.join(", ")}`);
}
if (result.conflicts.length) {
  console.log(`these days have both an imported total and foods logged in Morsel, so they count twice`);
  console.log(`until you delete one in the app: ${result.conflicts.join(", ")}`);
}
