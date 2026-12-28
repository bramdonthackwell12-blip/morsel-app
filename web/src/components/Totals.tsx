import { num } from "../lib/format";
import type { MealTotals } from "../lib/meals";

export function Totals({ totals }: { totals: MealTotals }) {
  const stats: [string, number | null, string][] = [
    ["Calories", totals.kcal, ""],
    ["Protein", totals.protein, " g"],
    ["Net carbs", totals.netCarbs, " g"],
    ["Fat", totals.fat, " g"],
  ];
  return (
    <dl className="grid grid-cols-4 gap-2 rounded-2xl bg-surface p-3 text-center" aria-label="Totals">
      {stats.map(([label, value, unit]) => (
        <div key={label} className="flex flex-col-reverse">
          <dt className="text-xs text-muted">{label}</dt>
          <dd className="numeric font-semibold">{num(value)}{value != null ? unit : ""}</dd>
        </div>
      ))}
    </dl>
  );
}
