import { expect, test } from "vitest";
import { notStarted, runState } from "./runs";
import type { LastRun } from "./types";

const run = (status: string, seen: string | null = null) => ({ status, last_seen_at: seen }) as LastRun;

test("a run that never started means Claude is unavailable", () => {
  expect(runState(run("stale"))).toBe("unavailable");
  expect(runState(run("failed"))).toBe("unavailable");
  // It started, so the trouble was with the work.
  expect(runState(run("stale", "2026-12-25T10:00:00Z"))).toBe("idle");
});

test("a run in progress counts as working, and a finished one as idle", () => {
  expect(runState(run("starting"))).toBe("working");
  expect(runState(run("running", "2026-12-25T10:00:00Z"))).toBe("working");
  expect(runState(run("done", "2026-12-25T10:00:00Z"))).toBe("idle");
  expect(runState(null)).toBe("idle");
});

test("why a run didn't start is said plainly", () => {
  expect(notStarted("daily cap of 24 runs reached")).toMatch(/24 runs for today/);
  expect(notStarted("fire failed with status 429")).toBe("Claude isn't answering. Morsel tries again every 15 minutes.");
  // Waiting doesn't fix these, so they say what does.
  expect(notStarted("fire secrets not set")).toMatch(/isn't connected yet.*address and token/);
  expect(notStarted("fire failed with status 401")).toMatch(/refused the token.*step 5/);
  expect(notStarted("fire failed with status 404")).toMatch(/can't find the task.*step 5/);
  expect(notStarted("something new")).toBe("Not started: something new.");
});
