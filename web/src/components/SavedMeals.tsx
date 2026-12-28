import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../lib/api";
import { num } from "../lib/format";
import { addRequest } from "../lib/mealDraft";
import { itemAmount, mealTotals, servingsLabel, slotForHour } from "../lib/meals";
import { newInput } from "../lib/outbox";
import type { Meal, SavedMeal, SavedMealItem } from "../lib/types";
import { useSaveInput } from "../lib/useOutbox";
import { useToday } from "../lib/useToday";
import { Choice } from "./Choice";
import { FoodSearch, GramsField, message, validGrams } from "./FoodSearch";
import { NewMeal } from "./MealBuilder";
import { Sheet } from "./Sheet";
import { Totals } from "./Totals";

const SLOTS: { id: Meal; label: string }[] = [
  { id: "breakfast", label: "Breakfast" },
  { id: "lunch", label: "Lunch" },
  { id: "dinner", label: "Dinner" },
  { id: "snack", label: "Snack" },
];
const SERVINGS = [0.5, 1, 1.5, 2];

const foodCount = (count: number) => `${count} food${count === 1 ? "" : "s"}`;

function useInvalidate() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries();
}

// Logs straight into today's diary. The database scales the amounts, not Claude.
function LogMeal({ meal }: { meal: SavedMeal }) {
  const today = useToday();
  const invalidate = useInvalidate();
  const [slot, setSlot] = useState<Meal>(() => slotForHour(new Date().getHours()));
  const [servings, setServings] = useState(1);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  async function log() {
    setBusy(true);
    setResult(null);
    try {
      await api.logSavedMeal(meal.id, today, slot, servings);
      await invalidate();
      const label = SLOTS.find((item) => item.id === slot)?.label.toLowerCase();
      setResult({ ok: true, text: `Logged ${servingsLabel(servings)} to ${label} today.` });
    } catch (err) {
      setResult({ ok: false, text: message(err, "Couldn't log it. Try again.") });
    }
    setBusy(false);
  }

  return (
    <section className="mt-3 rounded-2xl bg-surface p-3" aria-label="Log this meal">
      <div className="flex gap-2" role="group" aria-label="Meal">
        {SLOTS.map((item) => (
          <Choice key={item.id} selected={slot === item.id} onClick={() => setSlot(item.id)}>{item.label}</Choice>
        ))}
      </div>
      <div className="mt-2 flex gap-2" role="group" aria-label="Servings">
        {SERVINGS.map((value) => (
          <Choice key={value} selected={servings === value} onClick={() => setServings(value)} label={servingsLabel(value)}>
            {servingsLabel(value).replace(/ servings?$/, "")}
          </Choice>
        ))}
      </div>
      <button
        type="button"
        onClick={log}
        disabled={busy}
        className="mt-3 min-h-12 w-full rounded-2xl bg-action font-semibold text-white disabled:opacity-50"
      >
        {busy ? "Logging…" : "Log it"}
      </button>
      {result && <p className={`mt-2 text-sm ${result.ok ? "text-muted" : "text-bad"}`} role="status">{result.text}</p>}
    </section>
  );
}

function ItemRow({ item, canRemove }: { item: SavedMealItem; canRemove: boolean }) {
  const invalidate = useInvalidate();
  const [editing, setEditing] = useState(false);
  const [grams, setGrams] = useState(String(item.grams));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const value = Number(grams);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      await invalidate();
      setEditing(false);
    } catch (err) {
      setError(message(err, "Couldn't change that. Try again."));
    }
    setBusy(false);
  }

  const amount = item.quantity_text && !item.quantity_text.endsWith(" g")
    ? `${item.quantity_text} (${num(item.grams, 1)} g)`
    : `${num(item.grams, 1)} g`;

  return (
    <li>
      <button
        type="button"
        onClick={() => {
          setGrams(String(item.grams));
          setEditing(!editing);
        }}
        aria-expanded={editing}
        className="flex min-h-14 w-full items-center justify-between gap-3 py-2 text-left"
      >
        <span className="min-w-0">
          <span className="block font-medium leading-snug">{item.name}</span>
          <span className="block text-sm text-muted">{amount}{item.confidence === "low" ? " · Estimated" : ""}</span>
        </span>
        <span className="numeric shrink-0 font-medium">{num(itemAmount(item.per_100g, item.grams, "1008"))}</span>
      </button>
      {editing && (
        <div className="mb-3 rounded-2xl bg-surface-2 p-3">
          {item.assumption && <p className="mb-2 text-sm">Assumed: {item.assumption}</p>}
          <GramsField id={`grams-${item.id}`} value={grams} onChange={setGrams} per100g={item.per_100g} />
          {error && <p className="mt-1 text-sm text-bad">{error}</p>}
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => run(() => api.setMealItemGrams(item.id, value))}
              disabled={busy || !validGrams(value)}
              className="min-h-11 flex-1 rounded-xl bg-action font-semibold text-white disabled:opacity-50"
            >
              Save
            </button>
            {canRemove && (
              <button
                type="button"
                onClick={() => run(() => api.removeMealItem(item.id))}
                disabled={busy}
                className="min-h-11 flex-1 rounded-xl border-2 border-bad font-semibold text-bad disabled:opacity-50"
              >
                Remove
              </button>
            )}
            <button type="button" onClick={() => setEditing(false)} className="min-h-11 flex-1 rounded-xl bg-surface font-semibold">
              Cancel
            </button>
          </div>
          {!canRemove && <p className="mt-2 text-xs text-muted">A meal needs at least one food. To remove this one, delete the meal.</p>}
        </div>
      )}
    </li>
  );
}

function AddFood({ meal }: { meal: SavedMeal }) {
  const invalidate = useInvalidate();
  const saveInput = useSaveInput();
  const [open, setOpen] = useState(false);
  const [asked, setAsked] = useState<string | null>(null);

  if (!open) {
    return (
      <>
        <button type="button" onClick={() => setOpen(true)} className="mt-1 min-h-11 text-sm font-semibold text-primary-deep">
          Add a food
        </button>
        {asked && <p className="mb-1 text-sm text-muted" role="status">Claude is looking up “{asked}”. It'll be in this meal in a few minutes.</p>}
      </>
    );
  }

  return (
    <FoodSearch
      addLabel={`Add to ${meal.name}`}
      autoFocus
      onAdd={async (food, grams) => {
        await api.addMealItem(meal, food, grams);
        await invalidate();
      }}
      onDescribe={async (text) => {
        await saveInput(newInput(addRequest(meal.name, [text]), "app_text", crypto.randomUUID()));
        setAsked(text);
        setOpen(false);
      }}
      onCancel={() => setOpen(false)}
    />
  );
}

function Rename({ meal }: { meal: SavedMeal }) {
  const invalidate = useInvalidate();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(meal.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = name.trim();

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api.renameSavedMeal(meal.id, trimmed);
      await invalidate();
      setEditing(false);
    } catch (err) {
      setError(message(err, "Couldn't rename it. Try again."));
    }
    setBusy(false);
  }

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => {
          setName(meal.name);
          setEditing(true);
        }}
        className="min-h-11 text-sm font-semibold text-primary-deep"
      >
        Rename
      </button>
    );
  }

  return (
    <div className="mt-2 rounded-2xl bg-surface p-3">
      <label htmlFor="meal-name" className="text-sm text-muted">Name</label>
      <input
        id="meal-name"
        value={name}
        maxLength={80}
        onChange={(event) => setName(event.target.value)}
        className="mt-1 min-h-11 w-full rounded-xl bg-surface-2 px-3 text-base outline-none"
      />
      {error && <p className="mt-1 text-sm text-bad">{error}</p>}
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          onClick={save}
          disabled={busy || !trimmed || trimmed === meal.name}
          className="min-h-11 flex-1 rounded-xl bg-action font-semibold text-white disabled:opacity-50"
        >
          Save
        </button>
        <button type="button" onClick={() => setEditing(false)} className="min-h-11 flex-1 rounded-xl bg-surface-2 font-semibold">
          Cancel
        </button>
      </div>
    </div>
  );
}

function DeleteMeal({ meal, onDone }: { meal: SavedMeal; onDone: () => void }) {
  const invalidate = useInvalidate();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await api.deleteSavedMeal(meal.id);
      onDone();
      await invalidate();
    } catch (err) {
      setError(message(err, "Couldn't delete it. Try again."));
      setBusy(false);
    }
  }

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="mt-4 min-h-12 w-full rounded-2xl border-2 border-bad font-semibold text-bad"
      >
        Delete meal
      </button>
    );
  }

  return (
    <div className="mt-4 rounded-2xl bg-surface p-3">
      <p className="text-sm">Delete {meal.name}? Days you've already logged it keep their foods.</p>
      {error && <p className="mt-1 text-sm text-bad">{error}</p>}
      <div className="mt-3 flex gap-3">
        <button type="button" onClick={remove} disabled={busy} className="min-h-11 flex-1 rounded-xl bg-bad-fill font-semibold text-white disabled:opacity-50">
          {busy ? "Deleting…" : "Delete"}
        </button>
        <button type="button" onClick={() => setConfirming(false)} className="min-h-11 flex-1 rounded-xl bg-surface-2 font-semibold">
          Keep it
        </button>
      </div>
    </div>
  );
}

function MealSheet({ meal, onClose }: { meal: SavedMeal; onClose: () => void }) {
  return (
    <Sheet title={meal.name} onClose={onClose}>
      <Totals totals={mealTotals(meal.items)} />
      <LogMeal meal={meal} />

      <div className="mt-4 flex items-baseline justify-between">
        <h3 className="text-sm font-semibold">Foods</h3>
        <span className="text-xs text-muted">Tap one to change it</span>
      </div>
      <ul className="divide-y divide-line rounded-2xl bg-surface px-3">
        {meal.items.map((item) => (
          <ItemRow key={`${item.id}-${item.grams}`} item={item} canRemove={meal.items.length > 1} />
        ))}
      </ul>
      <AddFood key={meal.items.length} meal={meal} />
      <div>
        <Rename meal={meal} />
      </div>
      <DeleteMeal meal={meal} onDone={onClose} />
    </Sheet>
  );
}

export function SavedMeals() {
  const { data: meals, error } = useQuery({ queryKey: ["savedMeals"], queryFn: api.savedMeals });
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // Looked up by ID, so the sheet shows each change as soon as it saves.
  const open = meals?.find((meal) => meal.id === openId) ?? null;

  return (
    <section className="rounded-3xl bg-surface p-4 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold">My meals</h2>
        <button
          type="button"
          onClick={() => {
            setNote(null);
            setAdding(true);
          }}
          className="min-h-11 rounded-xl bg-primary-soft px-4 text-sm font-semibold text-primary-deep"
        >
          New meal
        </button>
      </div>
      {error && <p className="mt-1 text-sm text-bad">Couldn't load your meals. {(error as Error).message}</p>}
      {note && <p className="mt-1 text-sm text-muted" role="status">{note}</p>}
      {meals && meals.length === 0 && (
        <p className="mt-1 text-sm text-muted">
          None yet. Make one here, or end a log with “save this as chicken bowl”. Next time, just say
          “chicken bowl”.
        </p>
      )}
      {meals && meals.length > 0 && (
        <>
          <ul className="mt-1 divide-y divide-line">
            {meals.map((meal) => (
              <li key={meal.id}>
                <button
                  type="button"
                  onClick={() => setOpenId(meal.id)}
                  className="flex min-h-14 w-full items-center justify-between gap-3 py-2 text-left"
                >
                  <span className="min-w-0">
                    <span className="block font-medium leading-snug">{meal.name}</span>
                    <span className="block text-sm text-muted">{foodCount(meal.items.length)}</span>
                  </span>
                  <span className="numeric shrink-0 font-medium">
                    {num(mealTotals(meal.items).kcal)} <span className="text-sm font-normal text-muted">kcal</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-muted">Say a meal's name when you log, like “half a chicken bowl, no cheese”.</p>
        </>
      )}
      {open && <MealSheet meal={open} onClose={() => setOpenId(null)} />}
      {adding && (
        <NewMeal
          onClose={() => setAdding(false)}
          onSaved={(saved) => {
            setNote(saved);
            setAdding(false);
          }}
        />
      )}
    </section>
  );
}
