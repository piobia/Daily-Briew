"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { getSession, send } from "@/lib/client/api";
import { speak, stopSpeaking } from "@/lib/client/speech";
import { btnPrimary, btnSecondary, card } from "./Ui";

type Note = {
  title: string;
  start: string;
  end: string;
  location: string | null;
  attendees: string[];
  note: string;
  source: "model" | "fallback";
};

const hm = (iso: string) =>
  new Date(iso).toLocaleTimeString("pl-PL", {
    timeZone: "Europe/Warsaw",
    hour: "2-digit",
    minute: "2-digit",
  });

/** Notatka przed spotkaniem: tekst i odsłuchanie głosem lektora (albo przeglądarki). */
export function MeetingNote({
  a,
  c,
  e,
  autoplay,
}: {
  a: string;
  c: string;
  e: string;
  autoplay: boolean;
}) {
  const [note, setNote] = useState<Note | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const csrf = useRef("");

  useEffect(() => {
    let alive = true;
    (async () => {
      csrf.current = (await getSession())?.csrfToken ?? "";
      const r = await send<{ note: Note }>(
        "POST",
        "/api/meeting-note",
        csrf.current,
        { a, c, e },
      );
      if (!alive) return;
      if (!r.ok)
        return setError(
          r.status === 404
            ? "Nie znalazłem tego spotkania. Mogło zostać odwołane."
            : r.status === 429
              ? "Za dużo zapytań. Spróbuj za chwilę."
              : "Nie udało się przygotować notatki.",
        );
      setNote(r.data.note);
      if (autoplay) {
        setPlaying(true);
        // Przeglądarka może zablokować dźwięk bez dotknięcia: wtedy zostaje przycisk.
        await speak(r.data.note.note, csrf.current).catch(() => undefined);
        if (alive) setPlaying(false);
      }
    })();
    return () => {
      alive = false;
      stopSpeaking();
    };
  }, [a, c, e, autoplay]);

  async function play() {
    if (!note) return;
    if (playing) {
      stopSpeaking();
      return setPlaying(false);
    }
    setPlaying(true);
    await speak(note.note, csrf.current).catch(() => undefined);
    setPlaying(false);
  }

  if (error)
    return <p className="text-sm text-red-700 dark:text-red-400">{error}</p>;
  if (!note)
    return <p className="text-sm text-slate-500">Przygotowuję notatkę…</p>;
  return (
    <section className={`${card} space-y-4`}>
      <div>
        <p className="text-sm text-slate-500">
          {hm(note.start)}–{hm(note.end)}
          {note.location ? ` · ${note.location}` : ""}
        </p>
        <h2 className="mt-1 text-lg font-semibold">{note.title}</h2>
        {note.attendees.length > 0 && (
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {note.attendees.join(", ")}
          </p>
        )}
      </div>
      <p className="leading-relaxed">{note.note}</p>
      <div className="flex gap-2">
        <button type="button" onClick={play} className={btnPrimary}>
          {playing ? "Zatrzymaj" : "Odsłuchaj"}
        </button>
        <Link href="/" className={btnSecondary}>
          Strona główna
        </Link>
      </div>
    </section>
  );
}
