"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  applyInit,
  applyState,
  type JobInit,
  type JobState,
  type LiveJob,
} from "@/lib/studio/timeline";
import { readJson, writeJson } from "../ui/client";

const KEY = "aigen.live";
/** Bez połączenia zlecamy i tak: postęp dołączy później. */
const READY_WAIT_MS = 2_500;
/** Zadanie zlecił ktoś inny (np. worker na laptopie): pytamy o nie po numerze. */
const FOREIGN_AFTER_MS = 5_000;
const HIDDEN_RECONNECT_MS = 30_000;

/** Strumień prawdziwych zdarzeń ComfyUI dla bieżącego zadania. */
export function useLiveJob(promptId: string | null, active: boolean) {
  const [live, setLive] = useState<LiveJob | null>(null);
  const [clientId, setClientId] = useState<string | null>(null);
  const [foreign, setForeign] = useState<string | null>(null);
  const [epoch, setEpoch] = useState(0);
  const readyRef = useRef<(() => void) | null>(null);
  const liveId = live?.promptId ?? null;

  /** Otwiera nasłuch przed zleceniem, żeby nie zgubić początku. */
  const open = useCallback(async (): Promise<string> => {
    const id = `aigen-${crypto.randomUUID()}`;
    setLive(null);
    setForeign(null);
    const ready = new Promise<void>((resolve) => {
      readyRef.current = resolve;
      window.setTimeout(resolve, READY_WAIT_MS);
    });
    setClientId(id);
    await ready;
    return id;
  }, []);

  const close = useCallback(() => {
    setClientId(null);
    setForeign(null);
    setLive(null);
    writeJson(KEY, null);
  }, []);

  /** Po odświeżeniu strony: to, co ta przeglądarka już zmierzyła. */
  const resume = useCallback((id: string) => {
    const stored = readJson<LiveJob>(KEY);
    if (stored?.promptId === id && Array.isArray(stored.nodes)) setLive(stored);
  }, []);

  useEffect(() => {
    if (!active || !promptId || liveId === promptId) return;
    const timer = window.setTimeout(() => setForeign(promptId), clientId ? FOREIGN_AFTER_MS : 0);
    return () => window.clearTimeout(timer);
  }, [active, promptId, liveId, clientId]);

  // Wznowione zadanie ma już dane w `live`, ale strumień trzeba otworzyć na nowo.
  const wanted = foreign ?? (clientId ? null : active ? promptId : null);
  const query = wanted
    ? `prompt=${encodeURIComponent(wanted)}`
    : clientId
      ? `client=${encodeURIComponent(clientId)}`
      : null;

  useEffect(() => {
    if (!query) return;
    const source = new EventSource(`/api/jobs/live?${query}`);
    source.addEventListener("ready", () => readyRef.current?.());
    source.addEventListener("init", (e) => {
      const init = JSON.parse((e as MessageEvent<string>).data) as JobInit;
      setLive((prev) => applyInit(prev, init));
    });
    source.addEventListener("state", (e) => {
      const state = JSON.parse((e as MessageEvent<string>).data) as JobState;
      setLive((prev) => (prev ? applyState(prev, state, Date.now()) : prev));
    });
    let hiddenAt = 0;
    const onVisibility = () => {
      if (document.visibilityState === "hidden") hiddenAt = Date.now();
      // W tle połączenie mogło paść albo przejęło je inne urządzenie.
      else if (hiddenAt && Date.now() - hiddenAt > HIDDEN_RECONNECT_MS) setEpoch((n) => n + 1);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      source.close();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [query, epoch]);

  const doneCount = Object.keys(live?.state?.done ?? {}).length;
  const runningId = live?.state?.running?.id;
  const liveRef = useRef(live);
  useEffect(() => {
    liveRef.current = live;
  });
  useEffect(() => {
    if (liveRef.current?.state) writeJson(KEY, liveRef.current);
  }, [liveId, doneCount, runningId]);

  return { live: live && (!promptId || live.promptId === promptId) ? live : null, open, close, resume };
}
