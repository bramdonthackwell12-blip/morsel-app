import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Fold } from "../components/Fold";
import { Sheet } from "../components/Sheet";
import { api } from "../lib/api";
import { coverage, summarize } from "../lib/averages";
import { addDays } from "../lib/dates";
import { num } from "../lib/format";
import { CATEGORIES, listNames, percentOf, standouts } from "../lib/nutrients";
import type { NutrientRow } from "../lib/types";
import { useToday } from "../lib/useToday";

const RANGES = [
  { label: "Today", days: 1 },
  { label: "7 days", days: 7 },
  { label: "30 days", days: 30 },
  { label: "90 days", days: 90 },
];

function coverageNote(row: NutrientRow): string | null {
  if (row.entries_total === 0 || row.entries_with_data === row.entries_total) return null;
  if (row.entries_with_data === 0) return "No data for these foods";
  return `Known for ${row.entries_with_data} of ${row.entries_total} foods, so it may read low`;
}

function NutrientLine({ row, onOpen }: { row: NutrientRow; onOpen: () => void }) {
  const goal = row.target_min ?? row.target_max;
  const percent = percentOf(row);
  const note = coverageNote(row);

  return (
    <li>
      <button type="button" onClick={onOpen} className="block min-h-12 w-full py-2 text-left">
        <span className="flex items-baseline justify-between gap-3">
          <span className="font-medium">{row.name}</span>
          <span className="numeric shrink-0 text-sm">
            {row.avg_per_day === null ? "–" : `${num(row.avg_per_day, 1)} ${row.unit}`}
            {percent !== null && (
              <span className="text-muted"> · {num(percent)}%{row.target_min ? "" : " of limit"}</span>
            )}
          </span>
        </span>
        {goal !== null && (
          <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-surface-2">
            <span className="block h-full rounded-full bg-calories" style={{ width: `${Math.min(percent ?? 0, 100)}%` }} />
          </span>
        )}
        {note && <span className="mt-1 block text-xs text-muted">{note}</span>}
      </button>
    </li>
  );
}

function Contributors({ row, start, end, onClose }: { row: NutrientRow; start: string; end: string; onClose: () => void }) {
  const { data, isLoading } = useQuery({
    queryKey: ["contributors", row.nutrient_id, start, end],
    queryFn: () => api.nutrientContributors(row.nutrient_id, start, end),
  });

  return (
    <Sheet title={`${row.name} sources`} onClose={onClose}>
      {!isLoading && data?.length === 0 && <p className="text-muted">No foods with data for this nutrient.</p>}
      <ul className="divide-y divide-line rounded-2xl bg-surface px-3">
        {data?.map((item) => (
          <li key={item.food_name} className="numeric flex justify-between gap-3 py-2 text-sm">
            <span className="min-w-0">{item.food_name}</span>
            <span className="shrink-0 font-medium">{num(item.amount, 1)} {row.unit}</span>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

// The short version of the lists below: what's over a limit, and what's low.
function StandsOut({ report, partial, onOpen }: { report: NutrientRow[]; partial: boolean; onOpen: (row: NutrientRow) => void }) {
  const { over, low, unsure } = standouts(report);
  if (!report.some((row) => row.entries_total > 0)) return null;
  const list = (title: string, rows: NutrientRow[]) => rows.length > 0 && (
    <div className="mt-2">
      <h3 className="text-sm font-semibold text-muted">{title}</h3>
      <ul className="divide-y divide-line">
        {rows.map((row) => <NutrientLine key={row.nutrient_id} row={row} onOpen={() => onOpen(row)} />)}
      </ul>
    </div>
  );

  return (
    <section aria-label="What stands out" className="rounded-3xl bg-surface px-4 py-3 shadow-sm">
      <h2 className="font-semibold">What stands out</h2>
      {list("Over the limit", over)}
      {/* Everything is low until the day is over. */}
      {!partial && list("Low", low)}
      {over.length === 0 && (partial || low.length === 0) && (
        <p className="mt-1 text-sm text-muted">{partial ? "Nothing is over its limit so far." : "Nothing you have enough data for is over or low."}</p>
      )}
      {partial && <p className="mt-1 text-xs text-muted">Today isn't over, so anything low is left out.</p>}
      {!partial && unsure.length > 0 && (
        <p className="mt-2 border-t border-line pt-2 text-sm text-muted">
          <span className="font-semibold">Can't tell yet:</span> {listNames(unsure)}. {unsure.length === 1 ? "It reads" : "They read"} low,
          but over a third of your foods don't list {unsure.length === 1 ? "it" : "them"}.
        </p>
      )}
    </section>
  );
}

export function Nutrients() {
  const today = useToday();
  // A week, because today reads low until dinner.
  const [days, setDays] = useState(7);
  const [open, setOpen] = useState<NutrientRow | null>(null);
  const start = addDays(today, -(days - 1));

  const { data: report, error } = useQuery({
    queryKey: ["report", start, today],
    queryFn: () => api.nutrientReport(start, today),
  });

  // Only for how many of these days are finished. A single day is always itself.
  const { data: rows } = useQuery({
    queryKey: ["range", "day", start, today],
    queryFn: () => api.rangeTotals(start, today, "day"),
    enabled: days > 1,
  });
  const covered = rows?.length ? coverage(summarize(rows)) : null;

  return (
    <div className="space-y-4 pt-3">
      <h1 className="text-center text-lg font-semibold">Nutrients</h1>

      <div role="tablist" aria-label="Time range" className="grid grid-cols-4 gap-1 rounded-2xl bg-surface-2 p-1">
        {RANGES.map(({ label, days: value }) => (
          <button
            key={label}
            type="button"
            role="tab"
            aria-selected={days === value}
            onClick={() => setDays(value)}
            className={`min-h-11 rounded-xl text-sm font-medium ${days === value ? "bg-raised text-ink shadow-sm" : "text-muted"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {days > 1 && (
        <p className="text-center text-xs text-muted">
          Daily averages{covered && `, ${covered.over}`}
          {covered?.note && <span className="block">{covered.note}</span>}
        </p>
      )}
      {error && <p className="rounded-2xl bg-surface p-3 text-sm text-bad">Couldn't load nutrients. {(error as Error).message}</p>}

      {report && <StandsOut report={report} partial={days === 1} onOpen={setOpen} />}

      {report && (
        <section aria-label="All nutrients" className="divide-y divide-line rounded-3xl bg-surface px-4 py-1 shadow-sm">
          {CATEGORIES.map(({ id, label }) => {
            const rows = report.filter((row) => row.category === id);
            if (rows.length === 0) return null;
            return (
              <Fold key={id} title={label} detail={String(rows.length)}>
                <ul className="divide-y divide-line border-t border-line">
                  {rows.map((row) => <NutrientLine key={row.nutrient_id} row={row} onOpen={() => setOpen(row)} />)}
                </ul>
              </Fold>
            );
          })}
        </section>
      )}

      {open && <Contributors row={open} start={start} end={today} onClose={() => setOpen(null)} />}
    </div>
  );
}
