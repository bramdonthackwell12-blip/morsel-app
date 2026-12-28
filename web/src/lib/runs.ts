import type { LastRun } from "./types";

// "unavailable" means Claude never started: the subscription's limit is used up, or it's down.
export type RunState = "working" | "unavailable" | "idle";

export function runState(run: LastRun | null | undefined): RunState {
  if (!run) return "idle";
  if (run.status === "starting" || run.status === "running") return "working";
  if ((run.status === "failed" || run.status === "stale") && !run.last_seen_at) return "unavailable";
  return "idle";
}

// begin_run's reasons, said plainly.
export function notStarted(reason: string): string {
  if (reason === "a run is already active") return "Already analyzing. Results appear here shortly.";
  if (reason === "nothing is waiting") return "Nothing is waiting.";
  if (reason.startsWith("daily cap")) return "Morsel has used its 24 runs for today. This one is read as soon as there's room.";
  if (reason === "fire secrets not set") return "Claude isn't connected yet. Add the task's address and token in Supabase, as in step 5 of the setup guide.";
  if (/^fire failed with status 40[13]$/.test(reason)) return "Claude refused the token. Check it in Supabase, as in step 5 of the setup guide.";
  if (reason === "fire failed with status 404") return "Claude can't find the task. Check its address in Supabase, as in step 5 of the setup guide.";
  if (reason.startsWith("fire ")) return "Claude isn't answering. Morsel tries again every 15 minutes.";
  return `Not started: ${reason}.`;
}
