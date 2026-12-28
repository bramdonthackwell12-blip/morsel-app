import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { num } from "../lib/format";
import { itemAmount } from "../lib/meals";
import type { FoodChoice, NutrientValues } from "../lib/types";

const MAX_GRAMS = 5000;
export const validGrams = (grams: number) => grams > 0 && grams <= MAX_GRAMS;
export const message = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

export function GramsField({ id, value, onChange, per100g }: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  per100g: NutrientValues;
}) {
  const grams = Number(value);
  const valid = validGrams(grams);
  const kcal = valid ? itemAmount(per100g, grams, "1008") : null;
  return (
    <>
      <label htmlFor={id} className="text-sm text-muted">Amount in grams</label>
      <div className="mt-1 flex items-center gap-3">
        <input
          id={id}
          inputMode="decimal"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="numeric min-h-11 w-28 rounded-xl bg-surface-2 px-3 text-base outline-none"
        />
        <span className="numeric text-sm text-muted">g{kcal != null ? ` · about ${num(kcal)} kcal` : ""}</span>
      </div>
      {!valid && <p className="mt-1 text-sm text-bad">Enter an amount up to 5,000 g.</p>}
    </>
  );
}

function useDebounced(value: string, ms: number) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

// Finds a food Morsel already has numbers for and sets its amount. One it doesn't have can be
// described instead, for Claude to look up.
export function FoodSearch({ addLabel, onAdd, onDescribe, onCancel, autoFocus = false }: {
  addLabel: string;
  onAdd: (food: FoodChoice, grams: number) => Promise<void> | void;
  onDescribe: (text: string) => Promise<void> | void;
  onCancel?: () => void;
  autoFocus?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<FoodChoice | null>(null);
  const [grams, setGrams] = useState("");
  const [described, setDescribed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const term = useDebounced(query.trim().toLowerCase(), 250);
  const { data: results, isFetching, error: searchError } = useQuery({
    queryKey: ["searchFoods", term],
    queryFn: () => api.searchFoods(term),
    enabled: term.length >= 2,
  });

  // The results trail the typing a little. They stay up while a word grows, but never answer a
  // search that's been cleared or changed.
  const current = term.length >= 2 && query.trim().toLowerCase().startsWith(term);

  function reset() {
    setQuery("");
    setPicked(null);
    setDescribed(null);
    setError(null);
  }

  async function run(action: () => Promise<void> | void) {
    setBusy(true);
    setError(null);
    try {
      await action();
      reset();
    } catch (err) {
      setError(message(err, "Couldn't add that. Try again."));
    }
    setBusy(false);
  }

  const back = (label: string, onClick: () => void) => (
    <button type="button" onClick={onClick} className="min-h-11 flex-1 rounded-xl bg-surface-2 font-semibold">{label}</button>
  );

  if (picked) {
    const value = Number(grams);
    return (
      <div className="mt-2 rounded-2xl bg-surface p-3">
        <p className="font-medium">{picked.name}</p>
        <p className="mb-2 text-sm text-muted">{picked.detail}</p>
        <GramsField id="new-food-grams" value={grams} onChange={setGrams} per100g={picked.per_100g} />
        {error && <p className="mt-1 text-sm text-bad">{error}</p>}
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            onClick={() => run(() => onAdd(picked, value))}
            disabled={busy || !validGrams(value)}
            className="min-h-11 flex-1 rounded-xl bg-action font-semibold text-white disabled:opacity-50"
          >
            {busy ? "Adding…" : addLabel}
          </button>
          {back("Back", () => setPicked(null))}
        </div>
      </div>
    );
  }

  if (described !== null) {
    return (
      <div className="mt-2 rounded-2xl bg-surface p-3">
        <label htmlFor="describe-food" className="text-sm text-muted">What is it, and how much?</label>
        <textarea
          id="describe-food"
          autoFocus
          rows={2}
          maxLength={500}
          value={described}
          onChange={(event) => setDescribed(event.target.value)}
          placeholder="1 cup Trader Joe's cauliflower gnocchi"
          className="mt-1 w-full resize-none rounded-xl bg-surface-2 p-3 leading-snug outline-none"
        />
        <p className="mt-1 text-xs text-muted">Claude looks it up, usually within 5 minutes. It isn't logged.</p>
        {error && <p className="mt-1 text-sm text-bad">{error}</p>}
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            onClick={() => run(() => onDescribe(described.trim()))}
            disabled={busy || !described.trim()}
            className="min-h-11 flex-1 rounded-xl bg-action font-semibold text-white disabled:opacity-50"
          >
            {addLabel}
          </button>
          {back("Back", () => setDescribed(null))}
        </div>
      </div>
    );
  }

  return (
    <div className="mt-2 rounded-2xl bg-surface p-3">
      <label htmlFor="food-search" className="text-sm text-muted">Search your foods</label>
      <input
        id="food-search"
        type="search"
        autoFocus={autoFocus}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Black beans"
        className="mt-1 min-h-11 w-full rounded-xl bg-surface-2 px-3 text-base outline-none"
      />
      {searchError && <p className="mt-2 text-sm text-bad">{message(searchError, "Search didn't work.")}</p>}
      {current && results && results.length > 0 && (
        <ul className="mt-2 divide-y divide-line" aria-label="Matching foods">
          {results.map((choice) => (
            <li key={choice.key}>
              <button
                type="button"
                onClick={() => {
                  setPicked(choice);
                  setGrams(String(choice.grams ?? 100));
                }}
                className="flex min-h-12 w-full flex-col justify-center py-1 text-left"
              >
                <span className="font-medium leading-snug">{choice.name}</span>
                <span className="text-sm text-muted">{choice.detail}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {current && !isFetching && results?.length === 0 && (
        <p className="mt-2 text-sm text-muted">No foods match.</p>
      )}
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setDescribed(query.trim())}
          className="min-h-11 text-left text-sm font-semibold text-primary-deep"
        >
          Not there? Describe it
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className="min-h-11 text-sm font-semibold text-primary-deep">Cancel</button>
        )}
      </div>
    </div>
  );
}
