import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { LogSheet } from "./components/LogSheet";
import { TabBar, type Tab } from "./components/TabBar";
import { UpdatePrompt } from "./components/UpdatePrompt";
import { ReviewSheet } from "./components/WeeklyReview";
import { api } from "./lib/api";
import { useOutboxSender } from "./lib/useOutbox";
import { Login } from "./screens/Login";
import { More } from "./screens/More";
import { Nutrients } from "./screens/Nutrients";
import { Today } from "./screens/Today";
import { Trends } from "./screens/Trends";

// The evening notification opens /?log=1, straight into the Log sheet, and the weekly one /?review=1.
const asksFor = (url: string, what: "log" | "review") => new URL(url, location.origin).searchParams.has(what);

export function App() {
  const [email, setEmail] = useState<string | null | undefined>(undefined);
  const [tab, setTab] = useState<Tab>("today");
  // The past day Today is showing. Null is today, and follows it past 4 am.
  const [day, setDay] = useState<string | null>(null);
  const [logOpen, setLogOpen] = useState(() => asksFor(location.href, "log"));
  const [reviewOpen, setReviewOpen] = useState(() => asksFor(location.href, "review"));
  const queryClient = useQueryClient();

  // The page keeps its scroll when its contents change, so each new screen starts at the top.
  const show = useCallback((next: Tab, nextDay: string | null = null) => {
    setTab(next);
    setDay(nextDay);
    window.scrollTo(0, 0);
  }, []);
  useOutboxSender(Boolean(email));

  useEffect(() => {
    const refresh = () => {
      api.getUserEmail().then(setEmail);
    };
    refresh();
    return api.onAuthChange(refresh);
  }, []);

  useEffect(() => {
    if (!email) return;
    api.keepPushOn().catch(() => {});
    return api.subscribe(() => queryClient.invalidateQueries());
  }, [email, queryClient]);

  // Tapping a notification while Morsel is already open.
  useEffect(() => {
    if (asksFor(location.href, "log") || asksFor(location.href, "review")) history.replaceState(null, "", "/");
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type !== "open") return;
      show("today");
      setLogOpen((open) => open || asksFor(event.data.url, "log"));
      setReviewOpen(asksFor(event.data.url, "review"));
    };
    navigator.serviceWorker?.addEventListener("message", onMessage);
    return () => navigator.serviceWorker?.removeEventListener("message", onMessage);
  }, [show]);

  return (
    <>
      <UpdatePrompt />
      {import.meta.env.MODE === "demo" && (import.meta.env.PROD || new URLSearchParams(location.search).get("demo") === "live") && (
        <p className="demo-label bg-primary-soft px-4 py-2 text-center text-sm text-primary-deep">
          A demo with made-up data. It knows 20 foods, and nothing you do here is saved.
        </p>
      )}
      {email === null && <Login />}
      {email && (
        <div className="mx-auto min-h-dvh max-w-xl">
          <main className="safe-top px-4 pb-32">
            {tab === "today" && <Today day={day} onDay={(next) => show("today", next)} onReview={() => setReviewOpen(true)} />}
            {tab === "trends" && <Trends onReview={() => setReviewOpen(true)} />}
            {tab === "nutrients" && <Nutrients />}
            {tab === "more" && <More email={email} />}
          </main>
          <TabBar tab={tab} onTab={show} onLog={() => setLogOpen(true)} />
          {reviewOpen && <ReviewSheet onClose={() => setReviewOpen(false)} />}
          {logOpen && <LogSheet day={day} onClose={() => setLogOpen(false)} />}
        </div>
      )}
    </>
  );
}
