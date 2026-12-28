import { addDays, dayHeading } from "../lib/dates";

// The arrows move a day at a time. Tapping the date opens the phone's own calendar.
export function DayHeader({ date, today, onDate }: { date: string; today: string; onDate: (date: string | null) => void }) {
  const go = (next: string) => onDate(next >= today ? null : next);
  const arrow = "flex size-11 shrink-0 items-center justify-center text-xl text-muted disabled:opacity-30";

  return (
    <header className="flex items-center">
      <div className="flex flex-1">
        <button type="button" onClick={() => go(addDays(date, -1))} aria-label="Previous day" className={arrow}>‹</button>
      </div>
      <div className="relative flex min-h-11 items-center gap-1.5 rounded-xl px-2 pointer-fine:focus-within:ring-2 pointer-fine:focus-within:ring-primary">
        <h1 className="whitespace-nowrap text-lg font-semibold">{dayHeading(date, today)}</h1>
        <svg viewBox="0 0 24 24" className="size-4 text-primary-deep" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 9h16M8 3v4M16 3v4M6 5h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z" />
        </svg>
        {/* Invisible, but it's what gets tapped, because only a real tap on it opens the calendar. */}
        <input
          type="date"
          aria-label="Choose a day"
          value={date}
          max={today}
          onChange={(event) => go(event.target.value || today)}
          onClick={(event) => {
            // With a mouse, only the little icon would open it.
            if (matchMedia("(pointer: fine)").matches) event.currentTarget.showPicker?.();
          }}
          className="absolute inset-0 size-full cursor-pointer appearance-none opacity-0"
        />
      </div>
      <div className="flex flex-1 items-center justify-end">
        {date < today && (
          <button type="button" onClick={() => onDate(null)} className="min-h-11 px-1 text-sm font-semibold text-primary-deep">
            Today
          </button>
        )}
        <button type="button" onClick={() => go(addDays(date, 1))} disabled={date >= today} aria-label="Next day" className={arrow}>›</button>
      </div>
    </header>
  );
}
