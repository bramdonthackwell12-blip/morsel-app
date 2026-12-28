import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../lib/api";
import { num } from "../lib/format";
import { entryTotals } from "../lib/meals";
import { CATEGORIES } from "../lib/nutrients";
import type { FoodEntry } from "../lib/types";
import { Fold } from "./Fold";
import { Sheet } from "./Sheet";
import { Totals } from "./Totals";

const SOURCE_LABEL: Record<string, string> = {
  usda: "USDA database",
  off: "Open Food Facts",
  web: "Published nutrition, from the web",
  estimate: "Claude's estimate",
  custom: "Added by you",
  import: "Imported history",
};

// Imported history has totals by day, not by food, so the foods are listed without numbers.
function ImportedFoods({ date }: { date: string }) {
  const { data: foods } = useQuery({
    queryKey: ["importedServings", date],
    queryFn: () => api.importedServings(date),
  });
  if (!foods?.length) return null;

  return (
    <>
      <h3 className="mt-4 mb-1 text-sm font-semibold">Foods logged that day</h3>
      <ul className="divide-y divide-line rounded-2xl bg-surface px-3">
        {foods.map((food, index) => (
          <li key={index} className="flex justify-between gap-3 py-2 text-sm">
            <span className="min-w-0">{food.food_name}</span>
            {food.amount && <span className="shrink-0 text-muted">{food.amount}</span>}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-muted">
        Your imported history has totals for each day, not each food, so these have no numbers of
        their own.
      </p>
    </>
  );
}

// The preview is only a guide. edit_entry_grams works out the saved values.
function AmountEditor({ entry, onDone }: { entry: FoodEntry; onDone: () => void }) {
  const current = Number(entry.grams);
  const [grams, setGrams] = useState(String(current));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const value = Number(grams);
  const valid = value > 0 && value <= 5000;
  const preview = valid && entry.kcal != null ? (Number(entry.kcal) * value) / current : null;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api.editEntryGrams(entry.id, value);
      await queryClient.invalidateQueries();
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't change that. Try again.");
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 rounded-2xl bg-surface p-3">
      <label htmlFor="entry-grams" className="text-sm text-muted">Amount in grams</label>
      <div className="mt-1 flex items-center gap-3">
        <input
          id="entry-grams"
          inputMode="decimal"
          value={grams}
          onChange={(event) => setGrams(event.target.value)}
          className="numeric min-h-11 w-28 rounded-xl bg-surface-2 px-3 text-base outline-none"
        />
        <span className="numeric text-sm text-muted">
          g{preview !== null ? ` · about ${num(preview)} kcal` : ""}
        </span>
      </div>
      {!valid && <p className="mt-1 text-sm text-bad">Enter an amount up to 5,000 g.</p>}
      {error && <p className="mt-1 text-sm text-bad">{error}</p>}
      <div className="mt-3 flex gap-3">
        <button
          type="button"
          onClick={save}
          disabled={busy || !valid}
          className="min-h-11 flex-1 rounded-xl bg-action font-semibold text-white disabled:opacity-50"
        >
          {busy ? "Saving…" : "Save"}
        </button>
        <button type="button" onClick={onDone} className="min-h-11 flex-1 rounded-xl bg-surface-2 font-semibold">
          Cancel
        </button>
      </div>
    </div>
  );
}

function DeleteEntry({ entry, onDone }: { entry: FoodEntry; onDone: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const queryClient = useQueryClient();

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await api.deleteEntry(entry);
      await queryClient.invalidateQueries();
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't delete that. Try again.");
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
        Delete entry
      </button>
    );
  }

  return (
    <div className="mt-4 rounded-2xl bg-surface p-3">
      <p className="text-sm">Delete {entry.name}? It comes out of your totals. You can log it again afterwards.</p>
      {error && <p className="mt-1 text-sm text-bad">{error}</p>}
      <div className="mt-3 flex gap-3">
        <button
          type="button"
          onClick={remove}
          disabled={busy}
          className="min-h-11 flex-1 rounded-xl bg-bad-fill font-semibold text-white disabled:opacity-50"
        >
          {busy ? "Deleting…" : "Delete"}
        </button>
        <button
          type="button"
          onClick={() => setConfirming(false)}
          className="min-h-11 flex-1 rounded-xl bg-surface-2 font-semibold"
        >
          Keep it
        </button>
      </div>
    </div>
  );
}

export function EntrySheet({ entry, onClose }: { entry: FoodEntry; onClose: () => void }) {
  const [editing, setEditing] = useState(false);
  const { data: report } = useQuery({
    queryKey: ["report", entry.diary_date, entry.diary_date],
    queryFn: () => api.nutrientReport(entry.diary_date, entry.diary_date),
  });

  const known = (report ?? []).filter((row) => entry.nutrients[row.nutrient_id] != null);

  return (
    <Sheet title={entry.name} onClose={onClose}>
      <Totals totals={entryTotals(entry)} />

      <dl className="mt-3 divide-y divide-line rounded-2xl bg-surface px-3 text-sm">
        <div className="flex min-h-11 items-center justify-between gap-4">
          <dt className="text-muted">Amount</dt>
          <dd className="flex items-center gap-3 text-right">
            <span>
              {entry.quantity_text ?? "–"}
              {/* An edited amount is already in grams, so it isn't repeated. */}
              {entry.grams && !entry.quantity_text?.endsWith(" g") ? ` (${num(entry.grams)} g)` : ""}
            </span>
            {entry.grams != null && !editing && (
              <button type="button" onClick={() => setEditing(true)} aria-label="Change amount" className="min-h-11 font-semibold text-primary-deep">
                Change
              </button>
            )}
          </dd>
        </div>
        <div className="flex min-h-11 items-center justify-between gap-4">
          <dt className="text-muted">Source</dt>
          <dd className="text-right">{SOURCE_LABEL[entry.source] ?? entry.source}</dd>
        </div>
      </dl>
      {editing && <AmountEditor entry={entry} onDone={() => setEditing(false)} />}

      {entry.assumption && (
        <p className="mt-3 rounded-xl bg-surface-2 p-3 text-sm">Assumed: {entry.assumption}</p>
      )}
      {entry.reasoning && <p className="mt-2 text-sm text-muted">{entry.reasoning}</p>}
      {entry.micros && (
        <p className="mt-2 text-sm text-muted">
          Vitamins and minerals the label doesn't list are filled in from USDA's {entry.micros.name}.
        </p>
      )}

      {entry.source === "import" && <ImportedFoods date={entry.diary_date} />}

      <h3 className="mt-4 mb-1 text-sm font-semibold">Nutrition</h3>
      <div className="divide-y divide-line rounded-2xl bg-surface px-3">
        {CATEGORIES.map(({ id, label }) => {
          const rows = known.filter((row) => row.category === id);
          if (rows.length === 0) return null;
          return (
            <Fold key={id} title={label} detail={String(rows.length)}>
              <ul className="divide-y divide-line border-t border-line">
                {rows.map((row) => (
                  <li key={row.nutrient_id} className="numeric flex justify-between gap-3 py-2 text-sm">
                    <span>{row.name}</span>
                    <span>{num(entry.nutrients[row.nutrient_id], 1)} {row.unit}</span>
                  </li>
                ))}
              </ul>
            </Fold>
          );
        })}
      </div>

      <DeleteEntry entry={entry} onDone={onClose} />
    </Sheet>
  );
}
