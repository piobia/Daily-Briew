"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { getJson, getSession } from "@/lib/client/api";
import { REVIEW_EVENT, STOP_EVENT, speak, speechRate, stopSpeaking } from "@/lib/client/speech";
import { CommandBar } from "./CommandBar";

type BriefItem = { id: string; createdAt: string; status: string };
type BriefDetail = { brief?: { id: string; audio: { status: string; parts: unknown[] } | null; content: { headline: string } | null } };

/** Ekran nie gaśnie, dopóki ekran jazdy jest otwarty (po powrocie do aplikacji blokada wraca). */
function useWakeLock() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    let alive = true;
    async function acquire() {
      if (!("wakeLock" in navigator) || document.visibilityState !== "visible") return;
      try {
        lock = await navigator.wakeLock.request("screen");
        if (!alive) return void lock.release();
        setOn(true);
        lock.addEventListener("release", () => setOn(false));
      } catch {
        setOn(false);
      }
    }
    const onVisible = () => void acquire();
    void acquire();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release();
    };
  }, []);
  return on;
}

/**
 * Tryb jazdy: wszystko pod kciukiem na jednym ekranie. Duże „Mów” (rozmowa z asystentem),
 * „Brief” (ostatnie nagranie), „Maile” (przegląd na karcie) i „Stop”, który ucina wszystko.
 */
export function DriveMode() {
  const awake = useWakeLock();
  const [brief, setBrief] = useState<{ index: number; count: number; headline: string } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const csrf = useRef("");
  /** Rośnie przy każdym „Stop” i nowym briefie: stare odtwarzanie kończy się po cichu. */
  const run = useRef(0);

  useEffect(() => {
    getSession().then((s) => (csrf.current = s?.csrfToken ?? ""));
    const r = run;
    const a = audio;
    return () => {
      r.current++;
      a.current?.pause();
      window.dispatchEvent(new Event(STOP_EVENT));
    };
  }, []);

  function stopBrief() {
    run.current++;
    audio.current?.pause();
    setBrief(null);
  }

  function stopAll() {
    stopBrief();
    stopSpeaking();
    setNote(null);
    window.dispatchEvent(new Event(STOP_EVENT));
  }

  async function playBrief() {
    if (brief) return stopBrief();
    stopAll();
    const at = run.current;
    setNote("Szukam ostatniego briefu…");
    const list = await getJson<{ items: BriefItem[] }>("/api/briefs");
    const last = list.ok ? list.data.items.find((b) => b.status === "done") : undefined;
    const detail = last ? await getJson<BriefDetail>(`/api/briefs/${last.id}`) : null;
    if (at !== run.current) return;
    const b = detail?.ok ? detail.data.brief : undefined;
    if (!b || b.audio?.status !== "ready" || !b.audio.parts.length) {
      const say = last ? "Ostatni brief nie ma nagrania." : "Nie ma jeszcze żadnego briefu.";
      setNote(say);
      await speak(say, csrf.current);
      return;
    }
    setNote(null);
    const count = b.audio.parts.length;
    const headline = b.content?.headline ?? "Brief";
    audio.current ??= new Audio();
    const el = audio.current;
    const part = (index: number) => {
      if (at !== run.current) return;
      if (index >= count) return setBrief(null);
      setBrief({ index, count, headline });
      el.src = `/api/briefs/${b.id}/audio/${index}`;
      el.playbackRate = speechRate();
      el.onended = () => part(index + 1);
      el.onerror = () => part(index + 1);
      el.play().catch(() => setNote("Dotknij „Brief” jeszcze raz, żeby odtworzyć."));
    };
    part(0);
  }

  function mails() {
    stopBrief();
    stopSpeaking();
    setNote(null);
    window.dispatchEvent(new Event(REVIEW_EVENT));
  }

  const big = "flex flex-col items-center justify-center gap-1 rounded-3xl py-7 text-2xl font-bold shadow-sm transition active:scale-[0.97]";

  return (
    <div className="flex min-h-[80vh] flex-col gap-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Jazda</h1>
        <Link href="/" className="rounded-full border-2 border-slate-400 px-5 py-2 text-base font-medium dark:border-slate-500">
          Wyjdź
        </Link>
      </div>

      {/* Dotknięcie asystenta zatrzymuje odtwarzany brief, żeby nie mówiły dwa głosy naraz. */}
      <div onClickCapture={() => brief && stopBrief()}>
        <CommandBar drive />
      </div>

      {(brief || note) && (
        <p className="rounded-2xl bg-indigo-50 p-4 text-lg dark:bg-indigo-950/60" aria-live="polite">
          {brief ? `${brief.headline} · część ${brief.index + 1} z ${brief.count}` : note}
        </p>
      )}

      <div className="mt-auto grid grid-cols-2 gap-3">
        <button onClick={() => void playBrief()} className={`${big} ${brief ? "bg-amber-500 text-slate-950" : "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950"}`}>
          <span aria-hidden>{brief ? "⏸" : "▶"}</span>
          {brief ? "Zatrzymaj" : "Brief"}
        </button>
        <button onClick={mails} className={`${big} bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950`}>
          <span aria-hidden>✉</span>
          Maile
        </button>
        <button onClick={stopAll} className={`${big} col-span-2 bg-rose-600 py-6 text-white`}>
          ■ Stop
        </button>
      </div>

      <p className="text-center text-sm text-slate-500">
        {awake ? "Ekran nie zgaśnie, dopóki ten widok jest otwarty." : "Ta przeglądarka może wygaszać ekran."} ·{" "}
        <Link href="/auto" className="underline">
          Tryb auto
        </Link>
      </p>
    </div>
  );
}
