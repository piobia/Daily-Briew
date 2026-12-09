"use client";
import { useState } from "react";
import { getSession, send } from "@/lib/client/api";

type Report = { accounts: number; revokeFailed: number; briefs: number; runs: number; actions: number; conversations: number; audio: number; push: number };

/** „Wyczyść wszystko”: dwa kroki (przycisk, potem wpisanie słowa USUŃ). */
export function WipeAll() {
  const [open, setOpen] = useState(false);
  const [word, setWord] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function wipe() {
    setBusy(true);
    setError(null);
    const csrf = (await getSession())?.csrfToken ?? "";
    const r = await send<Report>("DELETE", "/api/data", csrf, { confirm: word.trim().toUpperCase() });
    setBusy(false);
    if (!r.ok) return setError(r.status === 400 ? "Wpisz dokładnie USUŃ." : "Nie udało się. Spróbuj jeszcze raz.");
    setDone(r.data);
  }

  if (done) {
    return (
      <section className="rounded-3xl border border-emerald-300 bg-emerald-50 p-5 text-sm dark:border-emerald-800 dark:bg-emerald-950/40">
        <p className="font-medium">Wyczyszczone.</p>
        <p className="mt-1">
          Odłączone konta: {done.accounts}, briefy: {done.briefs}, nagrania: {done.audio}, rozmowy: {done.conversations}, powiadomienia: {done.push}.
        </p>
        {done.revokeFailed > 0 && <p className="mt-1 text-amber-800 dark:text-amber-300">Google nie potwierdził unieważnienia dostępu dla {done.revokeFailed} kont. Usuń dostęp „Brief” ręcznie w ustawieniach konta Google (myaccount.google.com/permissions).</p>}
      </section>
    );
  }

  return (
    <section className="rounded-3xl border border-rose-200 bg-white/80 p-5 dark:border-rose-900/60 dark:bg-slate-900/70">
      <h2 className="font-medium text-rose-700 dark:text-rose-400">Wyczyść wszystko</h2>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
        Odłącza konta Google i odbiera aplikacji dostęp, usuwa wszystkie briefy, nagrania, historię asystenta i powiadomienia. Logowanie i ustawienia zostają.
      </p>
      {!open ? (
        <button onClick={() => setOpen(true)} className="mt-3 rounded-xl border border-rose-300 px-4 py-2 text-sm font-medium text-rose-700 dark:border-rose-800 dark:text-rose-400">
          Wyczyść wszystko…
        </button>
      ) : (
        <div className="mt-3 space-y-2">
          <label className="block text-sm">
            Tego nie da się cofnąć. Wpisz <b>USUŃ</b>, żeby potwierdzić:
            <input value={word} onChange={(e) => setWord(e.target.value)} autoComplete="off" className="mt-1 block w-full rounded-xl border border-slate-300 bg-transparent px-3 py-2 dark:border-slate-700" />
          </label>
          <div className="flex gap-2">
            <button onClick={() => void wipe()} disabled={busy || word.trim().toUpperCase() !== "USUŃ"} className="rounded-xl bg-rose-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-40">
              {busy ? "Czyszczę…" : "Usuń wszystko"}
            </button>
            <button onClick={() => (setOpen(false), setWord(""))} className="rounded-xl border border-slate-300 px-4 py-2 text-sm dark:border-slate-700">
              Anuluj
            </button>
          </div>
          {error && <p className="text-sm text-rose-700 dark:text-rose-400">{error}</p>}
        </div>
      )}
    </section>
  );
}
