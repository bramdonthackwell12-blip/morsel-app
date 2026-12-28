export function Choice({ selected, onClick, label, children }: {
  selected: boolean;
  onClick: () => void;
  label?: string;
  children: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={label}
      onClick={onClick}
      className={`min-h-11 flex-1 rounded-xl px-2 text-sm font-semibold ${selected ? "bg-action text-white" : "bg-surface-2"}`}
    >
      {children}
    </button>
  );
}
