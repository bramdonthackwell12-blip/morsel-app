import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../lib/api";
import { num } from "../lib/format";
import { addRequest, clearDraft, emptyDraft, isBlank, type MealDraft, readDraft, saveRequest, toMealFood, withGrams, writeDraft } from "../lib/mealDraft";
import { itemAmount, mealTotals } from "../lib/meals";
import { newInput } from "../lib/outbox";
import type { MealFood } from "../lib/types";
import { useSaveInput } from "../lib/useOutbox";
import { FoodSearch, GramsField, message, validGrams } from "./FoodSearch";
import { Sheet } from "./Sheet";
import { Totals } from "./Totals";

function DraftFood({ food, onGrams, onRemove }: { food: MealFood; onGrams: (grams: number) => void; onRemove: () => void }) {
  const [editing, setEditing] = useState(false);
  const [grams, setGrams] = useState(String(food.grams));
  const value = Number(grams);

  return (
    <li>
      <button
        type="button"
        onClick={() => {
          setGrams(String(food.grams));
          setEditing(!editing);
        }}
        aria-expanded={editing}
        className="flex min-h-14 w-full items-center justify-between gap-3 py-2 text-left"
      >
        <span className="min-w-0">
          <span className="block font-medium leading-snug">{food.name}</span>
          <span className="block text-sm text-muted">
            {food.quantity_text && !food.quantity_text.endsWith(" g") ? `${food.quantity_text} (${num(food.grams, 1)} g)` : `${num(food.grams, 1)} g`}
          </span>
        </span>
        <span className="numeric shrink-0 font-medium">{num(itemAmount(food.per_100g, food.grams, "1008"))}</span>
      </button>
      {editing && (
        <div className="mb-3 rounded-2xl bg-surface-2 p-3">
          <GramsField id={`draft-${food.id}`} value={grams} onChange={setGrams} per100g={food.per_100g} />
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => {
                onGrams(value);
                setEditing(false);
              }}
              disabled={!validGrams(value)}
              className="min-h-11 flex-1 rounded-xl bg-action font-semibold text-white disabled:opacity-50"
            >
              Set amount
            </button>
            <button type="button" onClick={onRemove} className="min-h-11 flex-1 rounded-xl border-2 border-bad font-semibold text-bad">
              Remove
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

function Builder({ start, keep, onSaved }: { start: MealDraft; keep: boolean; onSaved: (note: string | null) => void }) {
  const [draft, setDraft] = useState(start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { data: meals } = useQuery({ queryKey: ["savedMeals"], queryFn: api.savedMeals });
  const queryClient = useQueryClient();
  const saveInput = useSaveInput();
  const name = draft.name.trim();
  const count = draft.foods.length + draft.described.length;

  function change(next: Partial<MealDraft>) {
    const changed = { ...draft, ...next };
    setDraft(changed);
    setError(null);
    if (keep) writeDraft(changed);
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      if (meals?.some((meal) => meal.id !== draft.id && meal.name.trim().toLowerCase() === name.toLowerCase())) {
        throw new Error(`You already have a meal called ${name}.`);
      }
      if (draft.foods.length > 0) await api.createSavedMeal({ id: draft.id, name, foods: draft.foods });
      if (draft.described.length > 0) {
        const request = draft.foods.length > 0 ? addRequest : saveRequest;
        await saveInput(newInput(request(name, draft.described), "app_text", draft.inputId));
      }
      if (keep) clearDraft();
      onSaved(draft.described.length > 0 ? `Claude is looking up the rest of ${name}. It'll be here in a few minutes.` : null);
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(message(err, "Couldn't save it. Try again."));
      setBusy(false);
    }
  }

  return (
    <>
      <label htmlFor="new-meal-name" className="text-sm text-muted">Name</label>
      <input
        id="new-meal-name"
        value={draft.name}
        maxLength={80}
        onChange={(event) => change({ name: event.target.value })}
        placeholder="Chicken bowl"
        className="mt-1 min-h-12 w-full rounded-2xl bg-surface px-3 text-base outline-none ring-1 ring-line focus:ring-2 focus:ring-primary"
      />

      {count > 0 && (
        <>
          <div className="mt-4 flex items-baseline justify-between">
            <h3 className="text-sm font-semibold">Foods</h3>
            <span className="text-xs text-muted">Tap one to change it</span>
          </div>
          <ul className="divide-y divide-line rounded-2xl bg-surface px-3" aria-label="Foods in this meal">
            {draft.foods.map((food) => (
              <DraftFood
                key={food.id}
                food={food}
                onGrams={(grams) => change({ foods: draft.foods.map((item) => (item.id === food.id ? withGrams(item, grams) : item)) })}
                onRemove={() => change({ foods: draft.foods.filter((item) => item.id !== food.id) })}
              />
            ))}
            {draft.described.map((text, index) => (
              <li key={`${index}-${text}`} className="flex min-h-14 items-center justify-between gap-3 py-2">
                <span className="min-w-0">
                  <span className="block font-medium leading-snug">{text}</span>
                  <span className="block text-sm text-muted">Claude will look it up</span>
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${text}`}
                  onClick={() => change({ described: draft.described.filter((_, at) => at !== index) })}
                  className="min-h-11 shrink-0 text-sm font-semibold text-bad"
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      <FoodSearch
        addLabel="Add"
        onAdd={(food, grams) => change({ foods: [...draft.foods, toMealFood(food, grams)] })}
        onDescribe={(text) => change({ described: [...draft.described, text] })}
      />

      {draft.foods.length > 0 && (
        <div className="mt-3">
          <Totals totals={mealTotals(draft.foods)} />
        </div>
      )}
      {error && <p className="mt-3 text-sm text-bad" role="alert">{error}</p>}
      <button
        type="button"
        onClick={save}
        disabled={busy || !name || count === 0}
        className="mt-3 min-h-12 w-full rounded-2xl bg-action font-semibold text-white disabled:opacity-50"
      >
        {busy ? "Saving…" : "Save meal"}
      </button>
      {keep && !isBlank(draft) && (
        <button
          type="button"
          onClick={() => {
            clearDraft();
            setDraft(emptyDraft());
          }}
          className="mt-1 min-h-11 w-full text-sm font-semibold text-bad"
        >
          Start over
        </button>
      )}
    </>
  );
}

export function NewMeal({ onClose, onSaved }: { onClose: () => void; onSaved: (note: string | null) => void }) {
  const [start] = useState(readDraft);
  return (
    <Sheet title="New meal" onClose={onClose}>
      <Builder start={start} keep onSaved={onSaved} />
    </Sheet>
  );
}

// Foods already in the diary, saved together. They become one line there, under the meal's name.
export function SaveAsMeal({ entryIds, onClose }: { entryIds: string[]; onClose: () => void }) {
  const [ids] = useState(entryIds);
  const { data: foods, error } = useQuery({
    queryKey: ["mealFoods", ids],
    queryFn: () => api.mealFoods(ids),
    staleTime: Infinity,
    gcTime: 0,
  });
  const [start, setStart] = useState<MealDraft | null>(null);
  if (foods && !start) setStart(emptyDraft(foods));

  return (
    <Sheet title="Save as a meal" onClose={onClose}>
      {error && <p className="text-sm text-bad">Couldn't load these foods. {message(error, "")}</p>}
      {start && <Builder start={start} keep={false} onSaved={onClose} />}
    </Sheet>
  );
}
