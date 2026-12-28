import type { ReactNode } from "react";

export type Tab = "today" | "trends" | "nutrients" | "more";

const icon = (path: ReactNode) => (
  <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {path}
  </svg>
);

const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: "today", label: "Today", icon: icon(<><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>) },
  { id: "trends", label: "Trends", icon: icon(<path d="M4 19V5M4 19h16M8 15v-4M12.5 15V8M17 15v-6" />) },
  { id: "nutrients", label: "Nutrients", icon: icon(<path d="M12 21c-4 0-7-3-7-7 0-5 7-11 7-11s7 6 7 11c0 4-3 7-7 7Z" />) },
  { id: "more", label: "More", icon: icon(<path d="M5 7h14M5 12h14M5 17h14" />) },
];

export function TabBar({ tab, onTab, onLog }: { tab: Tab; onTab: (tab: Tab) => void; onLog: () => void }) {
  const button = ({ id, label, icon }: (typeof TABS)[number]) => (
    <button
      key={id}
      type="button"
      onClick={() => onTab(id)}
      aria-current={tab === id ? "page" : undefined}
      className={`flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${tab === id ? "text-primary-deep" : "text-muted"}`}
    >
      {icon}
      {label}
    </button>
  );

  return (
    <nav className="safe-bottom fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface/95 backdrop-blur">
      <div className="mx-auto flex max-w-xl items-center px-2">
        {TABS.slice(0, 2).map(button)}
        <div className="flex w-20 justify-center">
          <button
            type="button"
            onClick={onLog}
            aria-label="Log food"
            className="flex size-14 -translate-y-3 items-center justify-center rounded-full bg-action text-white shadow-lg active:opacity-90"
          >
            <svg viewBox="0 0 24 24" className="size-7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
        </div>
        {TABS.slice(2).map(button)}
      </div>
    </nav>
  );
}
