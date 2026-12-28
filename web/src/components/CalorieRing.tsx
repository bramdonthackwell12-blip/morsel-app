import { num } from "../lib/format";

const SIZE = 168;
const STROKE = 12;
const RADIUS = (SIZE - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

// Until the day's report has loaded, or if it couldn't, the ring shows a dash rather than 0,
// so a failed load never reads as a day with nothing eaten.
export function CalorieRing({ eaten, target, ready = true }: { eaten: number | null; target: number | null; ready?: boolean }) {
  const progress = ready && target && eaten ? Math.min(eaten / target, 1) : 0;
  const remaining = !ready ? null : target !== null && eaten !== null ? target - eaten : target;

  return (
    <div className="relative mx-auto" style={{ width: SIZE, height: SIZE }}>
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="-rotate-90" role="img" aria-label={ready ? `${num(eaten ?? 0)} of ${num(target)} calories` : "Calories not loaded"}>
        <circle cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} fill="none" strokeWidth={STROKE} className="stroke-surface-2" />
        <circle
          cx={SIZE / 2}
          cy={SIZE / 2}
          r={RADIUS}
          fill="none"
          strokeWidth={STROKE}
          strokeLinecap="round"
          strokeDasharray={CIRCUMFERENCE}
          strokeDashoffset={CIRCUMFERENCE * (1 - progress)}
          className="stroke-calories transition-[stroke-dashoffset] duration-500"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="numeric text-4xl font-bold leading-none">{ready ? num(eaten ?? 0) : "–"}</span>
        <span className="mt-1 text-xs text-muted">calories</span>
        {remaining !== null && (
          <span className="numeric mt-1 text-sm font-medium">
            {remaining >= 0 ? `${num(remaining)} left` : `${num(-remaining)} over`}
          </span>
        )}
      </div>
    </div>
  );
}
