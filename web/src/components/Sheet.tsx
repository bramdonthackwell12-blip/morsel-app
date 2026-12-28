import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  // Where the keyboard was, to go back to. A tap leaves nothing to go back to.
  const [opener] = useState(() => (document.activeElement?.matches(":focus-visible") ? document.activeElement as HTMLElement : null));

  // The page behind stays put while a sheet is open.
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus({ preventScroll: true });
    return () => {
      document.body.style.overflow = previous;
      opener?.focus({ preventScroll: true });
    };
  }, [opener]);

  // Escape closes the sheet on top, and Tab stays inside it.
  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
    }
    if (event.key !== "Tab" || !panel.current) return;
    event.stopPropagation();
    const stops = [...panel.current.querySelectorAll<HTMLElement>("button, input, textarea, select, a[href], [tabindex='0']")]
      .filter((stop) => !stop.matches(":disabled") && stop.getClientRects().length > 0);
    const at = stops.indexOf(document.activeElement as HTMLElement);
    if (event.shiftKey ? at <= 0 : at === stops.length - 1) {
      event.preventDefault();
      stops.at(event.shiftKey ? -1 : 0)?.focus();
    }
  }

  return (
    <div className="fixed inset-0 z-30 flex items-end justify-center" role="dialog" aria-modal="true" aria-label={title} onKeyDown={onKeyDown}>
      <button type="button" tabIndex={-1} aria-label="Close" onClick={onClose} className="absolute inset-0 bg-black/40" />
      <div ref={panel} tabIndex={-1} className="outline-none safe-bottom relative max-h-[85dvh] w-full max-w-xl overflow-y-auto overscroll-contain rounded-t-3xl bg-bg px-4 shadow-xl">
        <div className="sticky top-0 z-10 -mx-4 mb-1 flex items-center justify-between gap-3 bg-bg px-4 pt-3 pb-2">
          <h2 className="text-lg leading-snug font-semibold">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 shrink-0 rounded-xl border-2 border-primary-deep px-4 text-sm font-semibold text-primary-deep"
          >
            Close
          </button>
        </div>
        <div className="pb-6">{children}</div>
      </div>
    </div>
  );
}
