"use client";
import { useEffect, useRef, useState } from "react";
import { getJson, getSession, send } from "@/lib/client/api";

type Voice = { id: string; name: string; gender: string };
const GENDER: Record<string, string> = { male: "męski", female: "żeński" };
const card = "rounded-3xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70";
const btn = "rounded-xl border border-slate-300 px-3 py-1.5 text-sm dark:border-slate-700 disabled:opacity-50";

/** Głos briefu: włączenie nagrań Speechify, wybór polskiego głosu i próbka. */
export function VoiceSettings() {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [voices, setVoices] = useState<Voice[]>([]);
  const [voiceId, setVoiceId] = useState("");
  const [voicesEn, setVoicesEn] = useState<Voice[]>([]);
  const [voiceIdEn, setVoiceIdEn] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const player = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    getJson<{ settings: { voiceId: string; voiceIdEn: string; audioEnabled: boolean } }>("/api/settings").then((r) => {
      if (r.ok) {
        setVoiceId(r.data.settings.voiceId);
        setVoiceIdEn(r.data.settings.voiceIdEn);
        setEnabled(r.data.settings.audioEnabled);
      }
    });
    getJson<{ configured: boolean; voices: Voice[] }>("/api/audio/voices").then((r) => {
      setConfigured(r.ok ? r.data.configured : true);
      if (r.ok) setVoices(r.data.voices);
      else setNote("Nie udało się pobrać listy głosów Speechify.");
    });
    getJson<{ voices: Voice[] }>("/api/audio/voices?lang=en").then((r) => r.ok && setVoicesEn(r.data.voices));
  }, []);

  async function save(patch: { voiceId?: string; voiceIdEn?: string; audioEnabled?: boolean }) {
    const s = await getSession();
    if (!s) return setNote("Sesja wygasła. Odśwież stronę.");
    const r = await send("PATCH", "/api/settings", s.csrfToken, patch);
    setNote(r.ok ? "Zapisano. Zmiana obowiązuje od następnego briefu." : "Nie udało się zapisać.");
  }

  async function sample(lang: "pl" | "en" = "pl") {
    const s = await getSession();
    const id = lang === "en" ? voiceIdEn : voiceId;
    if (!s || !id) return;
    setBusy(true);
    const res = await fetch("/api/audio/sample", { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": s.csrfToken }, body: JSON.stringify({ voiceId: id, lang }) });
    setBusy(false);
    if (!res.ok) return setNote("Nie udało się nagrać próbki.");
    const url = URL.createObjectURL(await res.blob());
    if (player.current) {
      player.current.src = url;
      player.current.play().catch(() => undefined);
    }
  }

  if (configured === null) return null;
  // Gdy aktualnego głosu nie ma na liście (np. lista się nie wczytała), i tak go pokazujemy.
  const withCurrent = (list: Voice[], id: string) => (list.some((v) => v.id === id) || !id ? list : [{ id, name: id, gender: "" }, ...list]);
  const options = withCurrent(voices, voiceId);
  const optionsEn = withCurrent(voicesEn, voiceIdEn);

  return (
    <section className={card}>
      <h2 className="font-medium">Głos lektora</h2>
      {!configured ? (
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
          Klucz Speechify nie jest jeszcze ustawiony (patrz README, etap 5). Do tego czasu brief czyta głos telefonu.
        </p>
      ) : (
        <div className="mt-3 space-y-3 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => {
                setEnabled(e.target.checked);
                save({ audioEnabled: e.target.checked });
              }}
            />
            Nagrywaj briefy głosem Speechify
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={voiceId}
              onChange={(e) => {
                setVoiceId(e.target.value);
                save({ voiceId: e.target.value });
              }}
              className="rounded-lg border border-slate-300 bg-transparent px-2 py-1 dark:border-slate-700"
            >
              {options.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                  {GENDER[v.gender] ? ` (${GENDER[v.gender]})` : ""}
                </option>
              ))}
            </select>
            <button onClick={() => sample("pl")} disabled={busy || !voiceId} className={btn}>
              {busy ? "Nagrywam…" : "Odsłuchaj próbkę"}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-slate-600 dark:text-slate-400">Angielski:</span>
            <select
              value={voiceIdEn}
              aria-label="Głos wersji angielskiej"
              onChange={(e) => {
                setVoiceIdEn(e.target.value);
                save({ voiceIdEn: e.target.value });
              }}
              className="rounded-lg border border-slate-300 bg-transparent px-2 py-1 dark:border-slate-700"
            >
              {optionsEn.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                  {GENDER[v.gender] ? ` (${GENDER[v.gender]})` : ""}
                </option>
              ))}
            </select>
            <button onClick={() => sample("en")} disabled={busy || !voiceIdEn} className={btn}>
              Próbka EN
            </button>
          </div>
          <audio ref={player} />
        </div>
      )}
      {note && <p className="mt-3 text-sm">{note}</p>}
    </section>
  );
}
