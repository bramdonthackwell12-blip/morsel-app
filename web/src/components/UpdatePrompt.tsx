import { useRegisterSW } from "virtual:pwa-register/react";

export function UpdatePrompt() {
  const { needRefresh: [needRefresh], updateServiceWorker } = useRegisterSW({
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      // iOS keeps a Home Screen app open for days without reloading it, so check for a new
      // version every time it comes back to the front.
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") registration.update().catch(() => {});
      });
    },
  });
  if (!needRefresh) return null;

  return (
    <div className="fixed inset-x-4 top-[calc(env(safe-area-inset-top)+8px)] z-40 mx-auto flex max-w-lg items-center justify-between gap-3 rounded-2xl bg-note p-3 text-sm text-white shadow-lg">
      <span>A new version of Morsel is ready.</span>
      <button type="button" onClick={() => updateServiceWorker(true)} className="min-h-10 rounded-xl bg-action px-3 font-semibold">
        Reload
      </button>
    </div>
  );
}
