"use client";
import { useEffect, useState } from "react";
import { getJson, getSession, post } from "@/lib/client/api";
import { btnPrimary, card } from "./Ui";

/** Wersja testowa: drugi, osobny użytkownik do sprawdzania zaproszeń między użytkownikami. */
export function TestUsers() {
  const [users, setUsers] = useState<string[] | null>(null);
  const [email, setEmail] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () => getJson<{ users?: { email: string }[] }>("/api/test-users").then((r) => setUsers(r.ok ? (r.data.users ?? []).map((u) => u.email) : null));
  useEffect(() => {
    void load();
  }, []);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNote(null);
    const csrf = (await getSession())?.csrfToken ?? "";
    const r = await post<{ note: string | null }>("/api/test-users", csrf, { email });
    setBusy(false);
    if (!r.ok) return setNote("Nie udało się dodać.");
    if (r.data.note) return setNote(r.data.note);
    setEmail("");
    setNote("Dodano. Ta osoba loguje się swoim kontem Google na tej stronie i podłącza swoją pocztę i kalendarz.");
    void load();
  }

  if (users === null) return null;
  return (
    <section className={card}>
      <h2 className="text-lg font-medium">Osoby testowe</h2>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">Tylko w wersji testowej. Każda osoba ma własne, osobne dane, więc możesz sprawdzić zaproszenia na spotkania między dwoma użytkownikami.</p>
      {users.length > 0 && (
        <ul className="mt-3 space-y-1 text-sm">
          {users.map((u) => (
            <li key={u} className="rounded-xl bg-slate-100 px-3 py-2 dark:bg-slate-800">{u}</li>
          ))}
        </ul>
      )}
      <form onSubmit={add} className="mt-3 flex flex-wrap gap-2">
        <label htmlFor="test-user" className="sr-only">Adres Google osoby testowej</label>
        <input id="test-user" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="adres Google, np. jan@gmail.com" className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2.5 dark:border-slate-700 dark:bg-slate-950" />
        <button className={btnPrimary} disabled={busy || !email.trim()}>Dodaj</button>
      </form>
      {note && <p className="mt-2 text-sm text-slate-600 dark:text-slate-300" role="status">{note}</p>}
    </section>
  );
}
