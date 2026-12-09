"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { SCRIPT_SECTIONS, type BriefAudio, type Script, type ScriptSection } from "@/lib/brief/types";
import { getSession, send } from "@/lib/client/api";

const LABELS_PL: Record<ScriptSection, string> = {
  intro: "Wstęp",
  actionRequired: "Do załatwienia",
  calendar: "Kalendarz",
  otherEmails: "Pozostałe maile",
  proposedActions: "Proponowane działania",
};
const LABELS_EN: Record<ScriptSection, string> = {
  intro: "Intro",
  actionRequired: "Action required",
  calendar: "Calendar",
  otherEmails: "Other emails",
  proposedActions: "Suggested actions",
};
const SPEEDS = [1, 1.25, 1.5];
const btn = "rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 disabled:opacity-40";

type Props = {
  briefId: string;
  title: string;
  audio: Omit<BriefAudio, "updatedAt"> & { updatedAt: string } | null;
  audioConfigured: boolean;
  script: Script;
  autoPlay: boolean;
  onAudioChange: () => void;
  lang?: "pl" | "en";
};

/** Odtwarzacz briefu: nagranie Speechify po fragmentach, a gdy go brak, głos przeglądarki. */
export function BriefPlayer(props: Props) {
  const { audio } = props;
  if (audio?.status === "ready" && audio.parts.length) return <AudioPlayer {...props} parts={audio.parts} />;
  return <FallbackPlayer {...props} />;
}

function AudioPlayer({ briefId, title, parts, autoPlay, onAudioChange, lang = "pl" }: Props & { parts: BriefAudio["parts"] }) {
  const LABELS = lang === "en" ? LABELS_EN : LABELS_PL;
  const ref = useRef<HTMLAudioElement>(null);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [error, setError] = useState(false);
  const wantPlay = useRef(autoPlay);

  const go = useCallback(
    (i: number) => {
      if (i < 0 || i >= parts.length) return;
      wantPlay.current = true;
      setIndex(i);
    },
    [parts.length],
  );

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.src = `/api/briefs/${briefId}/audio/${index}${lang === "en" ? "?lang=en" : ""}`;
    el.playbackRate = speed;
    if (wantPlay.current) el.play().catch(() => setPlaying(false));
    // speed celowo poza zależnościami: zmiana prędkości nie przeładowuje pliku.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [briefId, index, lang]);

  useEffect(() => {
    if (ref.current) ref.current.playbackRate = speed;
  }, [speed]);

  // Sterowanie z ekranu blokady i słuchawek.
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({ title, artist: LABELS[parts[index].section], album: "Brief" });
    navigator.mediaSession.setActionHandler("play", () => ref.current?.play());
    navigator.mediaSession.setActionHandler("pause", () => ref.current?.pause());
    navigator.mediaSession.setActionHandler("nexttrack", index < parts.length - 1 ? () => go(index + 1) : null);
    navigator.mediaSession.setActionHandler("previoustrack", index > 0 ? () => go(index - 1) : null);
  }, [index, parts, title, go, LABELS]);

  function toggle() {
    const el = ref.current;
    if (!el) return;
    if (el.paused) {
      wantPlay.current = true;
      el.play().catch(() => setError(true));
    } else el.pause();
  }

  return (
    <section className="rounded-2xl bg-indigo-50 p-5 dark:bg-indigo-950/50">
      <audio
        ref={ref}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onError={() => setError(true)}
        onEnded={() => (index < parts.length - 1 ? go(index + 1) : ((wantPlay.current = false), setPlaying(false)))}
      />
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={toggle} className="rounded-full bg-indigo-700 px-5 py-3 text-white" aria-label={playing ? "Pauza" : "Odtwórz"}>
          {playing ? "❚❚ Pauza" : "▶ Odtwórz"}
        </button>
        <button onClick={() => go(index - 1)} disabled={index === 0} className={btn} aria-label="Poprzednia część">
          ⏮
        </button>
        <button onClick={() => go(index + 1)} disabled={index >= parts.length - 1} className={btn} aria-label="Następna część">
          ⏭
        </button>
        <button onClick={() => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length])} className={btn} aria-label="Prędkość">
          {speed}×
        </button>
      </div>
      <p className="mt-3 text-sm">
        {LABELS[parts[index].section]} · część {index + 1} z {parts.length}
      </p>
      {error && <Rerecord briefId={briefId} lang={lang} onDone={onAudioChange} text="Nagranie jest niedostępne (mogło wygasnąć)." />}
    </section>
  );
}

function Rerecord({ briefId, onDone, text, lang = "pl" }: { briefId: string; onDone: () => void; text: string; lang?: "pl" | "en" }) {
  const [busy, setBusy] = useState(false);
  async function run() {
    const s = await getSession();
    if (!s) return;
    setBusy(true);
    await send("POST", `/api/briefs/${briefId}/audio${lang === "en" ? "?lang=en" : ""}`, s.csrfToken);
    setBusy(false);
    onDone();
  }
  return (
    <p className="mt-3 text-sm">
      {text}{" "}
      <button onClick={run} disabled={busy} className="underline disabled:opacity-50">
        {busy ? "Nagrywam…" : "Nagraj ponownie"}
      </button>
    </p>
  );
}

/** Bez nagrania: czyta skrypt syntezatorem przeglądarki (polski głos telefonu). */
function FallbackPlayer({ briefId, audio, audioConfigured, script, onAudioChange, lang = "pl" }: Props) {
  const [speaking, setSpeaking] = useState(false);
  const supported = typeof window !== "undefined" && "speechSynthesis" in window;

  const speak = useCallback(() => {
    const synth = window.speechSynthesis;
    synth.cancel();
    const texts = SCRIPT_SECTIONS.map((s) => script[s]).filter(Boolean);
    const voice = synth.getVoices().find((v) => v.lang.toLowerCase().startsWith(lang));
    texts.forEach((t, i) => {
      const u = new SpeechSynthesisUtterance(t);
      u.lang = lang === "en" ? "en-US" : "pl-PL";
      if (voice) u.voice = voice;
      if (i === texts.length - 1) u.onend = () => setSpeaking(false);
      synth.speak(u);
    });
    setSpeaking(true);
  }, [script, lang]);

  // Głos przeglądarki startuje tylko po dotknięciu (przeglądarki blokują go bez gestu), więc autoPlay pomijamy.
  useEffect(() => {
    return () => {
      if (supported) window.speechSynthesis.cancel();
    };
  }, [supported]);

  return (
    <section className="rounded-2xl bg-indigo-50 p-5 dark:bg-indigo-950/50">
      {audio?.status === "pending" ? (
        <p className="text-sm">{lang === "en" ? "Nagrywam angielską wersję…" : "Przygotowuję nagranie briefu…"}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            {supported && (
              <button
                onClick={() => (speaking ? (window.speechSynthesis.cancel(), setSpeaking(false)) : speak())}
                className="rounded-full bg-indigo-700 px-5 py-3 text-white"
              >
                {speaking ? "■ Zatrzymaj" : "▶ Czytaj głosem telefonu"}
              </button>
            )}
          </div>
          {audio?.status === "failed" && audioConfigured && <Rerecord briefId={briefId} lang={lang} onDone={onAudioChange} text="Nagranie Speechify się nie udało." />}
          {!audio && audioConfigured && <Rerecord briefId={briefId} lang={lang} onDone={onAudioChange} text="Ten brief nie ma nagrania." />}
        </>
      )}
    </section>
  );
}
