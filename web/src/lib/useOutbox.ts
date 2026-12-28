import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { api } from "./api";
import { addToOutbox, onOutboxChange, sendOutbox, waitingToSend } from "./outbox";
import type { NewInput } from "./types";

export const useWaitingToSend = () => useSyncExternalStore(onOutboxChange, waitingToSend);

function onSignalChange(callback: () => void) {
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
}
export const useOnline = () => useSyncExternalStore(onSignalChange, () => navigator.onLine !== false);

export function useSendOutbox() {
  const queryClient = useQueryClient();
  return useCallback(() => sendOutbox(api.addInput, () => queryClient.invalidateQueries()), [queryClient]);
}

// Kept on the phone first, so there's nothing to wait for and no signal is fine. When the phone's
// storage is full or turned off, it has to reach the database now, and says so if it can't.
export function useSaveInput() {
  const send = useSendOutbox();
  const queryClient = useQueryClient();
  return useCallback(async (input: NewInput) => {
    try {
      addToOutbox(input);
    } catch {
      await api.addInput(input);
      await queryClient.invalidateQueries();
      return;
    }
    send();
  }, [queryClient, send]);
}

const RETRY_MS = 30_000;

// Sends whatever is waiting when the app opens, comes back to the front or gets its signal
// back, and every half minute while something is still here.
export function useOutboxSender(ready: boolean) {
  const send = useSendOutbox();
  const waiting = useWaitingToSend().length > 0;

  useEffect(() => {
    if (!ready) return;
    send();
    const onShow = () => {
      if (document.visibilityState === "visible") send();
    };
    window.addEventListener("online", send);
    document.addEventListener("visibilitychange", onShow);
    return () => {
      window.removeEventListener("online", send);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [ready, send]);

  useEffect(() => {
    if (!ready || !waiting) return;
    const timer = setInterval(send, RETRY_MS);
    return () => clearInterval(timer);
  }, [ready, waiting, send]);
}
