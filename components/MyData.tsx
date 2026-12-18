"use client";
import { useEffect, useState } from "react";
import { getJson, getSession, send } from "@/lib/client/api";
import { btnPrimary, btnSecondary, card } from "./Ui";

type Usage = { briefs: number; audioSeconds: number; questions: number };
type Me = { owner: boolean; email: string | null; profile: { firstName: string; lastName: string; phone: string | null; company: string | null } | null; usage: Usage | null; limits: Usage | null };
const input = "mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950";

/** Mój profil, dzisiejsze zużycie, pobranie danych i usunięcie konta. */
export function MyData() {
  const [me, setMe] = useState<Me | null>(null);
  const [p, setP] = useState({ firstName: "", lastName: "", phone: "", company: "" });
  const [note, setNote] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [word, setWord] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void getJson<Me>("/api/me").then((r) => {
      if (!r.ok) return;
      setMe(r.data);
      const pr = r.data.profile;
      if (pr) setP({ firstName: pr.firstName, lastName: pr.lastName, phone: pr.phone ?? "", company: pr.company ?? "" });
    });
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const csrf = (await getSession())?.csrfToken ?? "";
    const r = await send("PATCH", "/api/me", csrf, p);
    setNote(r.ok ? "Zapisano." : "Nie udało się zapisać. Sprawdź pola (imię i nazwisko są wymagane).");
  }

  async function remove() {
    setBusy(true);
    setError(null);
    const csrf = (await getSession())?.csrfToken ?? "";
    const r = await send("DELETE", "/api/me", csrf, { confirm: word.trim().toUpperCase() });
    setBusy(false);
    if (!r.ok) return setError(r.status === 400 ? "Wpisz dokładnie USUŃ." : "Nie udało się. Spróbuj jeszcze raz.");
    window.location.href = "/login";
  }

  if (!me) return <p className="text-sm text-slate-500">Wczytuję…</p>;
  return (
    <div className="space-y-5">
      {!me.owner && (
        <section className={card}>
          <h2 className="text-lg font-medium">Mój profil</h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">Konto: {me.email}. Adresu logowania nie da się zmienić.</p>
          <form onSubmit={save} className="mt-3 grid grid-cols-2 gap-3 text-sm">
            <label>
              Imię
              <input required maxLength={60} value={p.firstName} onChange={(e) => setP({ ...p, firstName: e.target.value })} className={input} />
            </label>
            <label>
              Nazwisko
              <input required maxLength={80} value={p.lastName} onChange={(e) => setP({ ...p, lastName: e.target.value })} className={input} />
            </label>
            <label>
              Telefon
              <input type="tel" maxLength={30} value={p.phone} onChange={(e) => setP({ ...p, phone: e.target.value })} className={input} />
            </label>
            <label>
              Firma
              <input maxLength={120} value={p.company} onChange={(e) => setP({ ...p, company: e.target.value })} className={input} />
            </label>
            <div className="col-span-2 flex items-center gap-3">
              <button className={btnPrimary}>Zapisz</button>
              {note && <span role="status">{note}</span>}
            </div>
          </form>
        </section>
      )}

      {me.usage && me.limits && (
        <section className={card}>
          <h2 className="text-lg font-medium">Dzisiejsze limity</h2>
          <ul className="mt-2 space-y-1 text-sm">
            <li>Briefy: {me.usage.briefs} z {me.limits.briefs}</li>
            <li>
              Nagrania: {Math.round(me.usage.audioSeconds / 60)} z {Math.round(me.limits.audioSeconds / 60)} minut
            </li>
            <li>Pytania do asystenta: {me.usage.questions} z {me.limits.questions}</li>
          </ul>
          <p className="mt-2 text-xs text-slate-500">Liczniki zerują się o północy.</p>
        </section>
      )}

      <section className={card}>
        <h2 className="text-lg font-medium">Pobierz moje dane</h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Jeden plik JSON ze wszystkim, co aplikacja o Tobie przechowuje: profil, ustawienia, podłączone konta (bez kluczy dostępu), briefy, notatki, spotkania i zaproszenia.
        </p>
        <a href="/api/me/export" className={`${btnSecondary} mt-3 inline-block`}>
          Pobierz plik
        </a>
      </section>

      {!me.owner && (
        <section className="rounded-3xl border border-rose-200 bg-white/80 p-5 dark:border-rose-900/60 dark:bg-slate-900/70">
          <h2 className="font-medium text-rose-700 dark:text-rose-400">Usuń konto i wszystkie dane</h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Odłącza Twoje skrzynki i odbiera aplikacji dostęp, usuwa briefy, nagrania, notatki, spotkania, klucze dostępu, profil i osobisty klucz szyfrujący. Kopie zapasowe znikają najpóźniej po 14 dniach.
          </p>
          {!open ? (
            <button onClick={() => setOpen(true)} className="mt-3 rounded-xl border border-rose-300 px-4 py-2 text-sm font-medium text-rose-700 dark:border-rose-800 dark:text-rose-400">
              Usuń konto…
            </button>
          ) : (
            <div className="mt-3 space-y-2">
              <label className="block text-sm">
                Tego nie da się cofnąć. Wpisz <b>USUŃ</b>, żeby potwierdzić:
                <input value={word} onChange={(e) => setWord(e.target.value)} autoComplete="off" className="mt-1 block w-full rounded-xl border border-slate-300 bg-transparent px-3 py-2 dark:border-slate-700" />
              </label>
              <div className="flex gap-2">
                <button onClick={() => void remove()} disabled={busy || word.trim().toUpperCase() !== "USUŃ"} className="rounded-xl bg-rose-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-40">
                  {busy ? "Usuwam…" : "Usuń konto"}
                </button>
                <button onClick={() => (setOpen(false), setWord(""))} className="rounded-xl border border-slate-300 px-4 py-2 text-sm dark:border-slate-700">
                  Anuluj
                </button>
              </div>
              {error && <p className="text-sm text-rose-700 dark:text-rose-400">{error}</p>}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
