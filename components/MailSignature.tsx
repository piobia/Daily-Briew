"use client";
import { useEffect, useState } from "react";
import { getJson, getSession, send } from "@/lib/client/api";
import { btnPrimary, card } from "./Ui";

/** Moja stopka do maili ze Spotkania i szkiców odpowiedzi. Pusta = „Pozdrawiam, adres”. */
export function MailSignature() {
  const [text, setText] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getJson<{ settings: { mailSignature?: string } }>("/api/settings").then((r) => setText(r.ok ? (r.data.settings.mailSignature ?? "") : ""));
  }, []);

  async function save() {
    setBusy(true);
    setNote(null);
    const csrf = (await getSession())?.csrfToken ?? "";
    const r = await send<{ settings: { mailSignature: string } }>("PATCH", "/api/settings", csrf, { mailSignature: text ?? "" });
    setBusy(false);
    if (r.ok) setText(r.data.settings.mailSignature);
    setNote(r.ok ? "✓ Zapisano." : "Nie udało się zapisać.");
  }

  return (
    <section className={`${card} space-y-3`} aria-label="Stopka maili">
      <div>
        <h2 className="font-medium">Stopka maili</h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Dodaję ją na końcu maili z zakładki „Spotkanie” i szkiców odpowiedzi. Pusta: „Pozdrawiam” i Twój adres.
        </p>
      </div>
      <textarea
        value={text ?? ""}
        disabled={text === null}
        maxLength={500}
        rows={5}
        onChange={(e) => setText(e.target.value)}
        placeholder={"Pozdrawiam\nPiotr Kowalski\nFirma sp. z o.o.\ntel. 600 000 000"}
        aria-label="Treść stopki"
        className="w-full rounded-xl border border-slate-300 bg-white/80 px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-950/40"
      />
      <div className="flex items-center gap-3">
        <button disabled={busy || text === null} onClick={() => void save()} className={btnPrimary}>
          Zapisz stopkę
        </button>
        {note && <span className="text-sm">{note}</span>}
      </div>
    </section>
  );
}
