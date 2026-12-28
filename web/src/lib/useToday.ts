import { useEffect, useState } from "react";
import { diaryDate } from "./dates";

// Keeps "today" correct if the app stays open past 4 am, when the diary day turns over, or
// reopens the next day.
export function useToday(): string {
  const [today, setToday] = useState(() => diaryDate());

  useEffect(() => {
    const refresh = () => setToday(diaryDate());
    const timer = setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  return today;
}
