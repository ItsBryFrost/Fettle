import { useCallback, useEffect, useRef, useState } from "react";
import { checkUpdate, inApp, installUpdate, preview, type NewVersion } from "./api.ts";
import { PULSE } from "./recorder.ts";
import { useToast } from "./toasts.tsx";

const FIRST_CHECK = 5_000;
const CHECK_EVERY = 6 * 60 * 60_000;
/** Also when the window comes back, if the last check is older than this. */
const STALE = 15 * 60_000;

/** The answer to a check that someone asked for. */
export type Answer = "looking" | "newest" | { error: string } | null;

/** Looks for a new version now and then, silently. Nothing is downloaded or installed without a click. */
export function useUpdates() {
  const toast = useToast();
  const [found, setFound] = useState<NewVersion | null>(null);
  const [later, setLater] = useState<string | null>(null);
  const [answer, setAnswer] = useState<Answer>(null);
  const [installing, setInstalling] = useState(preview.get("update") === "installing");
  const busy = useRef(false);
  const last = useRef(0);

  const look = useCallback(async (asked: boolean) => {
    if (busy.current) return;
    busy.current = true;
    last.current = Date.now();
    if (asked) setAnswer("looking");
    try {
      const update = await checkUpdate();
      setFound(update);
      if (asked) {
        setLater(null);
        setAnswer(update ? null : "newest");
      }
    } catch (e) {
      // Without internet this is normal, so only someone who asked hears about it.
      if (asked) setAnswer({ error: String(e) });
    }
    busy.current = false;
  }, []);

  useEffect(() => {
    if (!inApp && preview.has("update")) void look(false);
    if (!inApp || PULSE || import.meta.env.DEV) return;
    const first = window.setTimeout(() => look(false), FIRST_CHECK);
    const every = window.setInterval(() => look(false), CHECK_EVERY);
    const back = () => {
      if (last.current && Date.now() - last.current > STALE) void look(false);
    };
    window.addEventListener("focus", back);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
      window.removeEventListener("focus", back);
    };
  }, [look]);

  const install = async () => {
    if (busy.current) return;
    busy.current = true;
    setInstalling(true);
    try {
      // Fettle closes during this.
      await installUpdate();
    } catch (e) {
      toast({ text: String(e), tone: "error" });
    }
    setInstalling(false);
    busy.current = false;
  };

  return {
    offer: found && found.version !== later ? found : null,
    answer,
    installing,
    check: () => void look(true),
    later: () => setLater(found?.version ?? null),
    install: () => void install(),
  };
}

export type Updates = ReturnType<typeof useUpdates>;
