#!/usr/bin/env node
// Command-line wrapper around agent-api for the cloud task. Uses curl because Node's fetch
// ignores the sandbox proxy. Run with no arguments to see the commands.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { supabaseUrl } = JSON.parse(readFileSync(new URL("../morsel.config.json", import.meta.url), "utf8"));
const ENDPOINT = `${supabaseUrl}/functions/v1/agent-api`;
const STATE_FILE = join(tmpdir(), "morsel-run.json");

const USAGE = `Commands:
  start '<payload json>'       Save the mode, run_id and token from the fire payload
  claim                        Claim waiting entries, with context
  lookup "<query>" [branded]   Search your foods and the food databases
  food <ref>                   Load a food by ref, returning food_id and portions
  submit                       Save one input's results, as JSON on stdin
  fill <entry_id> <ref>        Fill a saved entry's missing vitamins and minerals from a plain USDA food
  settle <entry_id> keep       Leave a guess from claim's recheck as an estimate
  settle <entry_id>            Replace it with the food given as JSON on stdin
  week                         Get the week to review, with its numbers
  review                       Save the weekly review, as JSON on stdin
  fail <input_id> "<reason>"   Give an input back for a retry
  finish "<summary>" [failed]  Close the run. Always the last command`;

function call(body) {
  const { token } = JSON.parse(readFileSync(STATE_FILE, "utf8"));
  const output = execFileSync(
    "curl",
    [
      "-sS",
      "-m",
      "60",
      "-X",
      "POST",
      "-H",
      "Content-Type: application/json",
      "-H",
      `Authorization: Bearer ${token}`,
      "--data-binary",
      "@-",
      "-w",
      "\n%{http_code}",
      ENDPOINT,
    ],
    { input: JSON.stringify(body), encoding: "utf8", maxBuffer: 10 * 1024 * 1024 },
  );

  const lines = output.trimEnd().split("\n");
  const status = Number(lines.pop());
  const text = lines.join("\n");
  if (status >= 400) {
    console.error(`agent-api returned ${status}: ${text}`);
    process.exit(1);
  }
  console.log(text);
}

const [command, ...args] = process.argv.slice(2);

switch (command) {
  case "start": {
    const { mode, run_id: runId, token } = JSON.parse(args[0]);
    if (!mode || !runId || !token) throw new Error("payload needs mode, run_id and token");
    writeFileSync(STATE_FILE, JSON.stringify({ mode, run_id: runId, token }), { mode: 0o600 });
    console.log(JSON.stringify({ mode, run_id: runId }));
    break;
  }
  case "claim":
    call({ op: "claim" });
    break;
  case "lookup":
    call({ op: "lookup", query: args[0], kind: args[1] === "branded" ? "branded" : "generic" });
    break;
  case "food":
    call({ op: "food", ref: args[0] });
    break;
  case "submit":
    call({ op: "submit", ...JSON.parse(readFileSync(0, "utf8")) });
    break;
  case "fill":
    call({ op: "fill_micros", entry_id: args[0], ref: args[1] });
    break;
  case "settle":
    call({
      op: "settle",
      entry_id: args[0],
      ...(args[1] === "keep" ? { keep: true } : { food: JSON.parse(readFileSync(0, "utf8")) }),
    });
    break;
  case "week":
    call({ op: "week" });
    break;
  case "review":
    call({ op: "save_review", ...JSON.parse(readFileSync(0, "utf8")) });
    break;
  case "fail":
    call({ op: "fail", input_id: args[0], error: args[1] });
    break;
  case "finish":
    call({ op: "finish", summary: args[0], failed: args[1] === "failed" });
    break;
  default:
    console.log(USAGE);
}
