import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { CalorieRing } from "../components/CalorieRing";
import { DayHeader } from "../components/DayHeader";
import { EntrySheet } from "../components/EntrySheet";
import { MacroBars } from "../components/MacroBars";
import { SaveAsMeal } from "../components/MealBuilder";
import { NotificationsOffer } from "../components/Notifications";
import { PendingCard, UnsentCard } from "../components/PendingCard";
import { NewReview } from "../components/WeeklyReview";
import { api } from "../lib/api";
import { dayHeading } from "../lib/dates";
import { num, timeAgo } from "../lib/format";
import { type EntryGroup, groupEntries, kcalTotal, servingsLabel } from "../lib/meals";
import { notStarted, type RunState, runState } from "../lib/runs";
import type { FoodEntry, Input, Meal, NutrientRow } from "../lib/types";
import { useOnline, useWaitingToSend } from "../lib/useOutbox";
import { useToday } from "../lib/useToday";

const MEALS: { id: Meal; label: string }[] = [
  { id: "breakfast", label: "Breakfast" },
  { id: "lunch", label: "Lunch" },
  { id: "dinner", label: "Dinner" },
  { id: "snack", label: "Snacks" },
  { id: "other", label: "Other" },
];

// Not a USDA nutrient: the reports calculate it as carbs minus fiber, matching Cronometer.
const NET_CARBS = 9001;

const row = (report: NutrientRow[] | undefined, id: number) =>
  report?.find((item) => item.nutrient_id === id);

function ProcessBar({ waiting, analyzing, run }: { waiting: number; analyzing: number; run: RunState }) {
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const queryClient = useQueryClient();

  async function processNow() {
    setBusy(true);
    setMessage(null);
    try {
      const result = await api.processNow();
      setMessage(result.started ? "Started. Results appear here shortly." : notStarted(result.reason ?? ""));
      await queryClient.invalidateQueries();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Couldn't start.");
    }
    setBusy(false);
  }

  // Nothing to press once a run is on its way.
  if (waiting === 0 || run === "working") {
    return (
      <div className="rounded-2xl bg-surface p-3 text-sm shadow-sm">
        <span className="font-semibold">{analyzing > 0 ? "Analyzing now." : "Claude is starting."}</span>{" "}
        <span className="text-muted">Results appear here shortly.</span>
      </div>
    );
  }

  return (
    <div className="rounded-2xl bg-surface p-3 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm">
          <span className="font-semibold">{waiting} waiting.</span>{" "}
          <span className="text-muted">
            {run === "unavailable"
              ? "Claude isn't answering right now. It's saved, and Morsel tries again every 15 minutes."
              : "Not in your totals yet."}
          </span>
        </p>
        <button type="button" onClick={processNow} disabled={busy} className="min-h-11 shrink-0 rounded-xl bg-action px-3 text-sm font-semibold text-white disabled:opacity-50">
          {run === "unavailable" ? "Try now" : "Process now"}
        </button>
      </div>
      {message && <p className="mt-1 text-sm text-muted">{message}</p>}
    </div>
  );
}

// Logs held up on any other day. Nothing else on this day's page would show them.
function StuckElsewhere({ date, today, onShow }: { date: string; today: string; onShow: (date: string) => void }) {
  const { data } = useQuery({ queryKey: ["stuck"], queryFn: api.stuckInputs });
  const others = (data ?? []).filter((input: Input) => input.local_date !== date);
  if (others.length === 0) return null;
  const [first] = others;
  const heading = dayHeading(first.local_date, today).replace(/^(Today|Yesterday)$/, (day) => day.toLowerCase());

  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl bg-surface p-3 text-sm shadow-sm">
      <p>
        <span className="font-semibold">{others.length === 1 ? "1 log is" : `${others.length} logs are`} held up.</span>{" "}
        <span className="text-muted">{others.length === 1 ? "It's from" : "The first is from"} {heading}.</span>
      </p>
      <button type="button" onClick={() => onShow(first.local_date)} className="min-h-11 shrink-0 px-2 font-semibold text-primary-deep">
        Show {others.length === 1 ? "it" : "them"}
      </button>
    </div>
  );
}

function FoodRow({ entry, onOpen }: { entry: FoodEntry; onOpen: () => void }) {
  const estimated = entry.source === "estimate" || entry.confidence === "low";
  return (
    <li>
      <button type="button" onClick={onOpen} className="flex min-h-14 w-full items-center justify-between gap-3 py-2 text-left">
        <span className="min-w-0">
          <span className="block font-medium leading-snug">{entry.name}</span>
          <span className="block text-sm text-muted">
            {entry.quantity_text ?? (entry.grams ? `${num(entry.grams)} g` : "")}
            {estimated ? " · Estimated" : ""}
          </span>
        </span>
        <span className="numeric shrink-0 font-medium">{num(entry.kcal)}</span>
      </button>
    </li>
  );
}

function DeleteGroup({ group }: { group: EntryGroup }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const foods = `${group.entries.length} food${group.entries.length === 1 ? "" : "s"}`;

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await api.deleteEntryGroup(group.id);
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't delete that. Try again.");
      setBusy(false);
    }
  }

  if (!confirming) {
    return (
      <button type="button" onClick={() => setConfirming(true)} className="min-h-11 text-sm font-semibold text-bad">
        Delete {group.name}
      </button>
    );
  }

  return (
    <div className="my-2 rounded-2xl bg-surface-2 p-3">
      <p className="text-sm">
        Delete {group.name} and its {foods} from this day? Your saved meal stays.
      </p>
      {error && <p className="mt-1 text-sm text-bad">{error}</p>}
      <div className="mt-3 flex gap-3">
        <button type="button" onClick={remove} disabled={busy} className="min-h-11 flex-1 rounded-xl bg-bad-fill font-semibold text-white disabled:opacity-50">
          {busy ? "Deleting…" : "Delete"}
        </button>
        <button type="button" onClick={() => setConfirming(false)} className="min-h-11 flex-1 rounded-xl bg-surface font-semibold">
          Keep it
        </button>
      </div>
    </div>
  );
}

// A saved meal shows as one line with its total. Its foods open the same sheet as any entry.
function GroupRow({ group, onOpen }: { group: EntryGroup; onOpen: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const details = [
    `${group.entries.length} food${group.entries.length === 1 ? "" : "s"}`,
    group.servings != null && group.servings !== 1 ? servingsLabel(group.servings) : null,
  ].filter(Boolean).join(" · ");

  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex min-h-14 w-full items-center justify-between gap-3 py-2 text-left"
      >
        <span className="min-w-0">
          <span className="block font-medium leading-snug">{group.name}</span>
          <span className="block text-sm text-muted">{details}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          <span className="numeric font-medium">{num(kcalTotal(group.entries))}</span>
          <svg viewBox="0 0 24 24" className={`size-4 text-muted transition-transform ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
      </button>
      {open && (
        <div className="mb-2 border-l-2 border-line pl-3">
          <ul className="divide-y divide-line">
            {group.entries.map((entry) => <FoodRow key={entry.id} entry={entry} onOpen={() => onOpen(entry.id)} />)}
          </ul>
          <DeleteGroup group={group} />
        </div>
      )}
    </li>
  );
}

// Whether a past day counts in your averages. The database works it out, and this changes it when
// it's wrong. Today needs nothing: it counts by itself once it's over.
function DayCounts({ date, finished }: { date: string; finished: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const queryClient = useQueryClient();

  async function change() {
    setBusy(true);
    setError(null);
    try {
      await api.setDayFinished(date, !finished);
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save that. Try again.");
    }
    setBusy(false);
  }

  return (
    <section aria-label="Averages" className="px-2 text-sm text-muted">
      <div className="flex items-center justify-between gap-3">
        <p>{finished ? "Counts in your averages." : "Looks unfinished, so your averages skip it."}</p>
        <button type="button" onClick={change} disabled={busy} className="min-h-11 shrink-0 px-2 font-semibold text-primary-deep disabled:opacity-50">
          {finished ? "Leave out" : "Count it"}
        </button>
      </div>
      {error && <p className="mt-1 text-bad">{error}</p>}
    </section>
  );
}

// One meal of the day, with its total and, for foods eaten together, a way to keep them.
function MealSection({ label, entries, onOpen, onSave }: {
  label: string;
  entries: FoodEntry[];
  onOpen: (id: string) => void;
  onSave: (entryIds: string[]) => void;
}) {
  // Foods already in a saved meal are left out, and so are imported totals, which aren't foods.
  const loose = entries.filter((entry) => !entry.group_id && entry.source !== "import" && entry.grams);
  return (
    <section className="rounded-3xl bg-surface px-4 py-2 shadow-sm">
      <div className="flex items-baseline justify-between gap-3 pt-1">
        <h2 className="text-sm font-semibold text-muted">{label}</h2>
        <p className="numeric text-sm font-semibold">{num(kcalTotal(entries))} <span className="font-normal text-muted">kcal</span></p>
      </div>
      <ul className="divide-y divide-line">
        {groupEntries(entries).map((item) =>
          item.kind === "food"
            ? <FoodRow key={item.entry.id} entry={item.entry} onOpen={() => onOpen(item.entry.id)} />
            : <GroupRow key={item.id} group={item} onOpen={onOpen} />
        )}
      </ul>
      {loose.length > 1 && (
        <button
          type="button"
          onClick={() => onSave(loose.map((entry) => entry.id))}
          className="min-h-11 w-full border-t border-line text-left text-sm font-semibold text-primary-deep"
        >
          Save as a meal
        </button>
      )}
    </section>
  );
}

// `day` is null for today, which follows the date past 4 am.
export function Today({ day: picked, onDay, onReview }: {
  day: string | null;
  onDay: (day: string | null) => void;
  onReview: () => void;
}) {
  const today = useToday();
  // Looked up by ID, so the sheet shows an edit as soon as it saves and closes on a delete.
  const [openId, setOpenId] = useState<string | null>(null);
  const [saving, setSaving] = useState<string[] | null>(null);
  const date = picked ?? today;

  const { data: day, isLoading, error } = useQuery({ queryKey: ["day", date], queryFn: () => api.day(date) });
  const { data: report, error: reportError } = useQuery({
    queryKey: ["report", date, date],
    queryFn: () => api.nutrientReport(date, date),
  });
  const { data: lastRun } = useQuery({ queryKey: ["lastRun"], queryFn: api.lastRun });
  const online = useOnline();
  const run = runState(lastRun);

  const energy = row(report, 1008);
  const macro = (id: number) => row(report, id);

  const openEntry = day?.foods.find((entry) => entry.id === openId) ?? null;
  const waiting = day?.inputs.filter((input) => input.status === "pending").length ?? 0;
  const analyzing = day?.inputs.filter((input) => input.status === "processing").length ?? 0;
  const unsent = useWaitingToSend()
    .filter((input) => input.local_date === date && !day?.inputs.some((saved) => saved.id === input.id));
  const weight = day?.biometrics.find((item) => item.metric === "weight");

  return (
    <div className="space-y-4 pt-3">
      <DayHeader date={date} today={today} onDate={onDay} />

      {!online && (
        <p className="rounded-2xl bg-surface p-3 text-sm shadow-sm">
          <span className="font-semibold">No signal.</span>{" "}
          <span className="text-muted">You can still log. It's kept on this phone and sends by itself.</span>
        </p>
      )}
      {online && error && <p className="rounded-2xl bg-surface p-3 text-sm text-bad">Couldn't load this day. {(error as Error).message}</p>}
      {online && reportError && !error && (
        <p className="rounded-2xl bg-surface p-3 text-sm text-bad">Couldn't load today's totals. {(reportError as Error).message}</p>
      )}

      <section className="space-y-4 rounded-3xl bg-surface p-4 shadow-sm">
        <CalorieRing eaten={energy?.avg_per_day ?? null} target={energy?.target_min ?? null} ready={report !== undefined} />
        <MacroBars
          macros={[
            { label: "Protein", value: macro(1003)?.avg_per_day ?? null, target: macro(1003)?.target_min ?? null, color: "bg-protein" },
            { label: "Net carbs", value: macro(NET_CARBS)?.avg_per_day ?? null, target: macro(NET_CARBS)?.target_min ?? null, color: "bg-carbs" },
            { label: "Fat", value: macro(1004)?.avg_per_day ?? null, target: macro(1004)?.target_min ?? null, color: "bg-fat" },
          ]}
        />
      </section>

      {date === today && <NotificationsOffer />}
      {date === today && <NewReview onOpen={onReview} />}
      <StuckElsewhere date={date} today={today} onShow={(day) => onDay(day >= today ? null : day)} />
      {waiting + analyzing > 0 && <ProcessBar waiting={waiting} analyzing={analyzing} run={run} />}
      {unsent.map((input) => <UnsentCard key={input.id} input={input} online={online} />)}
      {day?.inputs.map((input) => <PendingCard key={input.id} input={input} />)}

      {MEALS.map(({ id, label }) => {
        const entries = day?.foods.filter((entry) => entry.meal === id) ?? [];
        if (entries.length === 0) return null;
        return <MealSection key={id} label={label} entries={entries} onOpen={setOpenId} onSave={setSaving} />;
      })}

      {(day?.exercise.length || weight || day?.notes.length) ? (
        <section className="space-y-1 rounded-3xl bg-surface p-4 text-sm shadow-sm">
          {day?.exercise.map((item) => (
            <p key={item.id} className="numeric flex justify-between gap-3">
              <span>{item.name}{item.duration_min ? `, ${num(item.duration_min)} min` : ""}</span>
              <span className="font-medium">−{num(item.kcal_burned)}</span>
            </p>
          ))}
          {weight && (
            <p className="numeric flex justify-between gap-3">
              <span>Weight</span>
              <span className="font-medium">{num(weight.value, 1)} {weight.unit}</span>
            </p>
          )}
          {day?.notes.map((note) => <p key={note.id} className="text-muted">{note.body}</p>)}
        </section>
      ) : null}

      {day && day.foods.length > 0 && date < today && (
        <DayCounts key={date} date={date} finished={day.finished} />
      )}

      {!isLoading && !error && day?.foods.length === 0 && day.inputs.length + unsent.length === 0 && (
        <p className="px-2 py-6 text-center text-muted">Nothing logged. Tap + to add what you ate.</p>
      )}

      {lastRun && date === today && (
        <p className="text-center text-xs text-muted">
          {run === "working"
            ? "Analyzing now."
            : run === "unavailable"
            ? `Claude didn't answer, ${timeAgo(lastRun.started_at)}.`
            : lastRun.status === "done"
            ? `Last analyzed ${timeAgo(lastRun.finished_at ?? lastRun.started_at)}.`
            : `Last analysis didn't finish, ${timeAgo(lastRun.started_at)}.`}
        </p>
      )}

      {openEntry && <EntrySheet entry={openEntry} onClose={() => setOpenId(null)} />}
      {saving && <SaveAsMeal entryIds={saving} onClose={() => setSaving(null)} />}
    </div>
  );
}
