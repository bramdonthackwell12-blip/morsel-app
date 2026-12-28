import { num } from "../lib/format";

interface Macro {
  label: string;
  value: number | null;
  target: number | null;
  color: string;
}

export function MacroBars({ macros }: { macros: Macro[] }) {
  return (
    <div className="grid grid-cols-3 gap-3">
      {macros.map(({ label, value, target, color }) => {
        const percent = target && value ? Math.min((value / target) * 100, 100) : 0;
        return (
          <div key={label}>
            <div className="text-xs text-muted">{label}</div>
            <div className="numeric text-base font-semibold">
              {num(value, 0)}
              <span className="text-xs font-normal text-muted">
                {target ? ` / ${num(target)} g` : " g"}
              </span>
            </div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-surface-2">
              <div className={`h-full rounded-full ${color}`} style={{ width: `${percent}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
