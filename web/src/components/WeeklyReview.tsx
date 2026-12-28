import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { weekRange } from "../lib/dates";
import { num } from "../lib/format";
import { averagesNote, comparedNote, isNew, markSeen } from "../lib/review";
import type { WeeklyReview } from "../lib/types";
import { Sheet } from "./Sheet";

const useReviews = () => useQuery({ queryKey: ["reviews"], queryFn: api.weeklyReviews });

function ReviewButton({ review, title, onOpen }: { review: WeeklyReview; title: string; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 rounded-3xl bg-surface p-4 text-left shadow-sm">
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-muted">{title}</span>
        <span className="mt-0.5 block font-semibold">{review.headline}</span>
      </span>
      <svg viewBox="0 0 24 24" className="size-5 shrink-0 text-muted" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="m9 6 6 6-6 6" />
      </svg>
    </button>
  );
}

// On Today only until it's been opened, so there's nothing to dismiss.
export function NewReview({ onOpen }: { onOpen: () => void }) {
  const latest = useReviews().data?.[0];
  return latest && isNew(latest) ? <ReviewButton review={latest} title="Your week is ready" onOpen={onOpen} /> : null;
}

export function LatestReview({ onOpen }: { onOpen: () => void }) {
  const latest = useReviews().data?.[0];
  return latest ? (
    <ReviewButton review={latest} title={`Weekly review, ${weekRange(latest.period_start, latest.period_end)}`} onOpen={onOpen} />
  ) : null;
}

function Numbers({ review }: { review: WeeklyReview }) {
  const { averages, compared_with: compared } = review.facts;
  return (
    <section aria-label="The numbers" className="rounded-2xl bg-surface p-4">
      <table className="numeric w-full text-right text-sm">
        <thead className="text-xs text-muted">
          <tr>
            <th scope="col" className="pb-1 text-left font-medium">A day</th>
            <th scope="col" className="pb-1 font-medium">This week</th>
            <th scope="col" className="pb-1 font-medium">Target</th>
            {compared && <th scope="col" className="pb-1 font-medium">Usual</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {averages.map((row) => {
            const unit = row.unit === "g" ? " g" : "";
            const cell = (value: number | null) => `${num(value, 1)}${value === null ? "" : unit}`;
            return (
              <tr key={row.name}>
                <th scope="row" className="py-1.5 text-left font-normal">{row.name}</th>
                <td className="font-semibold">{cell(row.average)}</td>
                <td>{cell(row.target)}</td>
                {compared && <td>{cell(row.usual)}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-muted">{averagesNote(review.facts)}{comparedNote(review.facts)}</p>
    </section>
  );
}

export function ReviewSheet({ onClose }: { onClose: () => void }) {
  const { data: reviews, error } = useReviews();
  const [chosen, setChosen] = useState<string | null>(null);
  const latest = reviews?.[0];
  const review = reviews?.find((item) => item.id === chosen) ?? latest;

  useEffect(() => {
    if (latest) markSeen(latest);
  }, [latest]);

  if (!review) {
    return (
      <Sheet title="Weekly review" onClose={onClose}>
        <p className="text-muted">
          {error ? `Couldn't load it. ${(error as Error).message}` : reviews ? "There isn't one yet. It comes on Mondays, after a week with at least 3 finished days." : "Loading…"}
        </p>
      </Sheet>
    );
  }

  const others = reviews!.filter((item) => item.id !== review.id);
  return (
    // A new key starts the sheet at the top when another week is chosen.
    <Sheet key={review.id} title={weekRange(review.period_start, review.period_end)} onClose={onClose}>
      <div className="space-y-4">
        <p className="text-xl leading-snug font-semibold">{review.headline}</p>
        <ul className="list-disc space-y-2 pl-5 marker:text-muted">
          {review.points.map((point) => <li key={point}>{point}</li>)}
        </ul>
        <section aria-label="One thing to try" className="rounded-2xl bg-primary-soft p-4">
          <h3 className="text-sm font-semibold">One thing to try</h3>
          <p className="mt-1">{review.suggestion}</p>
        </section>
        <Numbers review={review} />
        <p className="text-xs text-muted">Claude wrote the words. Morsel worked out the numbers.</p>
        {others.length > 0 && (
          <section aria-label="Other weeks">
            <h3 className="text-sm font-semibold text-muted">Other weeks</h3>
            <ul className="mt-1 divide-y divide-line rounded-2xl bg-surface px-4">
              {others.map((item) => (
                <li key={item.id}>
                  <button type="button" onClick={() => setChosen(item.id)} className="block min-h-12 w-full py-2 text-left">
                    <span className="block text-sm text-muted">{weekRange(item.period_start, item.period_end)}</span>
                    <span className="block">{item.headline}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Sheet>
  );
}
