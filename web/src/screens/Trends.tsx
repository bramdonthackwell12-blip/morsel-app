import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { LatestReview } from "../components/WeeklyReview";
import { CaloriesChart, MacrosChart, MACROS, type Point, WeightChart } from "../components/charts";
import { api } from "../lib/api";
import { coverage, rowStatus, summarize } from "../lib/averages";
import { bucketLabel, bucketsBetween, fullLabel, rangeFor } from "../lib/dates";
import { num } from "../lib/format";
import type { Bucket } from "../lib/types";
import { useToday } from "../lib/useToday";

const VIEWS: { id: Bucket; label: string }[] = [
  { id: "day", label: "Day" },
  { id: "week", label: "Week" },
  { id: "month", label: "Month" },
  { id: "year", label: "Year" },
];

const SWATCH: Record<string, string> = {
  protein_g: "bg-protein",
  carbs_g: "bg-carbs",
  fat_g: "bg-fat",
};

// Says what the dashed line is, and the lighter bars when there are any beside full ones. The
// line's name lives here because on the chart it lands on top of a bar.
function BarKey({ target, mixed }: { target: number | null; mixed: boolean }) {
  if (target === null && !mixed) return null;
  return (
    <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted" aria-label="Chart key">
      {target !== null && (
        <li className="numeric flex items-center gap-1.5">
          <span className="w-4 border-t border-dashed border-ink" aria-hidden="true" />Target {num(target)}
        </li>
      )}
      {mixed && (
        <>
          <li className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm bg-calories" aria-hidden="true" />Finished
          </li>
          <li className="flex items-center gap-1.5">
            <span className="size-2.5 shrink-0 rounded-sm border border-calories bg-calories/25" aria-hidden="true" />Unfinished: today, or under 60% of target
          </li>
        </>
      )}
    </ul>
  );
}

export function Trends({ onReview }: { onReview: () => void }) {
  const today = useToday();
  const [bucket, setBucket] = useState<Bucket>("day");
  const { start, end } = rangeFor(bucket, today);

  const { data: rows, error } = useQuery({
    queryKey: ["range", bucket, start, end],
    queryFn: () => api.rangeTotals(start, end, bucket),
  });
  const { data: report } = useQuery({
    queryKey: ["report", end, end],
    queryFn: () => api.nutrientReport(end, end),
  });
  const { data: weights } = useQuery({
    queryKey: ["weight", start, end],
    queryFn: () => api.weight(start, end),
  });

  // One slot for every period from the first one logged up to now. A period with nothing
  // logged keeps its place as a gap, so two bars side by side really are neighbours.
  const points: Point[] = useMemo(() => {
    if (!rows?.length) return [];
    const logged = new Map(rows.map((row) => [row.bucket, row]));
    return bucketsBetween(bucket, rows[0].bucket, end).map((key) => {
      const row = logged.get(key);
      return {
        key,
        label: bucketLabel(bucket, key),
        title: fullLabel(bucket, key),
        kcal: row?.kcal ?? null,
        protein_g: row?.protein_g ?? null,
        carbs_g: row?.carbs_g ?? null,
        fat_g: row?.fat_g ?? null,
        status: rowStatus(bucket, row),
        unfinished: row && row.finished_days === 0 ? 1 : 0,
      };
    });
  }, [rows, bucket, end]);

  const weightPoints: Point[] = useMemo(() => (weights ?? []).map((item) => ({
    key: item.id,
    label: bucketLabel(bucket === "day" ? "week" : bucket === "week" ? "week" : "month", item.diary_date),
    title: fullLabel("day", item.diary_date),
    value: item.value,
  })), [weights, bucket]);

  const target = report?.find((row) => row.nutrient_id === 1008)?.target_min ?? null;
  const summary = summarize(rows ?? []);
  const covered = coverage(summary);
  const mixed = points.some((point) => point.unfinished) && points.some((point) => point.kcal !== null && !point.unfinished);

  const card = "rounded-3xl bg-surface p-4 shadow-sm";

  return (
    <div className="space-y-4 pt-3">
      <h1 className="text-center text-lg font-semibold">Trends</h1>

      <LatestReview onOpen={onReview} />

      <div role="tablist" aria-label="Time range" className="grid grid-cols-4 gap-1 rounded-2xl bg-surface-2 p-1">
        {VIEWS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={bucket === id}
            onClick={() => setBucket(id)}
            className={`min-h-11 rounded-xl text-sm font-medium ${bucket === id ? "bg-raised text-ink shadow-sm" : "text-muted"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {error && <p className={`${card} text-sm text-bad`}>Couldn't load trends. {(error as Error).message}</p>}

      {rows && rows.length === 0 && (
        <p className="px-2 py-6 text-center text-muted">Nothing logged in this range yet.</p>
      )}

      {rows && rows.length > 0 && (
        <>
          <section className={card}>
            <h2 className="font-semibold">Calories</h2>
            <p className="numeric mt-0.5 text-sm text-muted">
              Averaging {num(summary.average("kcal"))} a day, {covered.over}
            </p>
            {covered.note && <p className="text-sm text-muted">{covered.note}</p>}
            <BarKey target={target} mixed={mixed} />
            <CaloriesChart data={points} target={target} />
          </section>

          <section className={card}>
            <h2 className="font-semibold">Macros</h2>
            <ul className="mt-1 mb-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {MACROS.map((macro) => (
                <li key={macro.key} className="numeric flex items-center gap-1.5">
                  <span className={`size-2.5 rounded-full ${SWATCH[macro.key]}`} aria-hidden="true" />
                  {macro.name} <span className="font-semibold">{num(summary.average(macro.key))} g</span>
                </li>
              ))}
            </ul>
            <MacrosChart data={points} />
          </section>

          {weightPoints.length > 0 && (
            <section className={card}>
              <h2 className="font-semibold">Weight</h2>
              <p className="numeric mt-0.5 text-sm text-muted">
                Latest {num(weightPoints.at(-1)?.value as number, 1)} {weights?.at(-1)?.unit}
              </p>
              <WeightChart data={weightPoints} unit={weights?.at(-1)?.unit ?? ""} />
            </section>
          )}

          <details className={card}>
            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-primary-deep">View as a table</summary>
            <div className="mt-2 overflow-x-auto">
              <table className="numeric w-full text-right text-sm">
                <thead className="text-muted">
                  <tr>
                    <th scope="col" className="py-1 text-left font-medium">Period</th>
                    <th scope="col" className="font-medium">kcal</th>
                    <th scope="col" className="font-medium">P</th>
                    <th scope="col" className="font-medium">C</th>
                    <th scope="col" className="font-medium">F</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {[...points].reverse().map((point) => (
                    <tr key={point.key}>
                      <th scope="row" className="py-1 text-left font-normal">
                        {point.title}
                        {point.status && <span className="block text-xs text-muted">{point.status}</span>}
                      </th>
                      <td>{num(point.kcal as number | null)}</td>
                      <td>{num(point.protein_g as number | null)}</td>
                      <td>{num(point.carbs_g as number | null)}</td>
                      <td>{num(point.fat_g as number | null)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </div>
  );
}
