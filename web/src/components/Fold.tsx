import type { ReactNode } from "react";

// A heading that opens to its rows, so a long list starts short.
export function Fold({ title, detail, className = "", children }: {
  title: string;
  detail?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <details className={`group ${className}`}>
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
        <span className="font-semibold">{title}</span>
        <span className="flex shrink-0 items-center gap-2 text-sm text-muted">
          {detail}
          <svg viewBox="0 0 24 24" className="size-4 transition-transform group-open:rotate-180" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
      </summary>
      {children}
    </details>
  );
}
