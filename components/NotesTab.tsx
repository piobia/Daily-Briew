"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { getJson, getSession, send } from "@/lib/client/api";
import { NOTES_CHANGED_EVENT } from "@/lib/client/speech";
import { btnPrimary, btnSecondary, card } from "./Ui";

type Note = { id: string; text: string; done: boolean; createdAt: string };

const input = "w-full rounded-xl border border-slate-300 bg-white/80 px-3 py-2.5 dark:border-slate-700 dark:bg-slate-950/40";

function when(iso: string) {
  return new Date(iso).toLocaleDateString("pl-PL", { timeZone: "Europe/Warsaw", day: "numeric", month: "short" });
}

/**
 * Zakładka „Notatki”: punkty do odhaczania. Asystent dopisuje je głosem („zanotuj: …”),
 * tutaj możesz je odhaczyć, poprawić albo usunąć. Zmiany zapisują się od razu.
 */
export function NotesTab() {
  const [items, setItems] = useState<Note[] | null>(null);
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const csrf = useRef("");

  const token = useCallback(async () => {
    if (!csrf.current) csrf.current = (await getSession())?.csrfToken ?? "";
    return csrf.current;
  }, []);

  const apply = useCallback((r: { ok: boolean; data: { items: Note[] } }) => {
    if (r.ok) setItems(r.data.items);
    else setError("Nie udało się wczytać notatek.");
  }, []);
  const load = useCallback(() => getJson<{ items: Note[] }>("/api/notes").then(apply), [apply]);

  useEffect(() => {
    getJson<{ items: Note[] }>("/api/notes").then(apply);
    const onChanged = () => void load();
    window.addEventListener(NOTES_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(NOTES_CHANGED_EVENT, onChanged);
  }, [load, apply]);

  async function add() {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    setError(null);
    const r = await send<{ error?: string }>("POST", "/api/notes", await token(), { text: t });
    setBusy(false);
    if (!r.ok) return setError(r.data.error ?? "Nie udało się zapisać.");
    setText("");
    void load();
  }

  async function patch(n: Note, change: { done?: boolean; text?: string }) {
    setError(null);
    // Od razu na ekranie; przy błędzie wczytujemy listę od nowa.
    setItems((prev) => prev?.map((x) => (x.id === n.id ? { ...x, ...change } : x)) ?? prev);
    const r = await send("PATCH", `/api/notes/${n.id}`, await token(), change);
    if (!r.ok) setError("Nie udało się zapisać zmiany.");
    void load();
  }

  async function remove(n: Note) {
    setError(null);
    setItems((prev) => prev?.filter((x) => x.id !== n.id) ?? prev);
    const r = await send("DELETE", `/api/notes/${n.id}`, await token());
    if (!r.ok) setError("Nie udało się usunąć.");
    void load();
  }

  async function saveEdit() {
    if (!editing) return;
    const n = items?.find((x) => x.id === editing.id);
    const t = editing.text.trim();
    setEditing(null);
    if (n && t && t !== n.text) await patch(n, { text: t });
  }

  const open = items?.filter((n) => !n.done) ?? [];
  const done = items?.filter((n) => n.done) ?? [];

  function row(n: Note) {
    if (editing?.id === n.id) {
      return (
        <li key={n.id} className="space-y-2 rounded-2xl border border-slate-200 p-3 dark:border-slate-800">
          <textarea
            autoFocus
            rows={2}
            maxLength={300}
            value={editing.text}
            onChange={(e) => setEditing({ ...editing, text: e.target.value })}
            aria-label="Treść notatki"
            className={input}
          />
          <div className="grid grid-cols-3 gap-2">
            <button onClick={() => void saveEdit()} className={btnPrimary}>
              Zapisz
            </button>
            <button onClick={() => setEditing(null)} className={btnSecondary}>
              Anuluj
            </button>
            <button
              onClick={() => {
                setEditing(null);
                void remove(n);
              }}
              className="rounded-xl border border-rose-300 px-4 py-2.5 text-rose-700 dark:border-rose-800 dark:text-rose-400"
            >
              Usuń
            </button>
          </div>
        </li>
      );
    }
    return (
      <li key={n.id} className="flex items-start gap-3 rounded-2xl border border-slate-200 px-3 py-2.5 dark:border-slate-800">
        <input
          type="checkbox"
          checked={n.done}
          onChange={() => void patch(n, { done: !n.done })}
          aria-label={n.done ? `Przywróć: ${n.text}` : `Odhacz: ${n.text}`}
          className="mt-0.5 h-6 w-6 shrink-0 accent-indigo-700"
        />
        <button onClick={() => setEditing({ id: n.id, text: n.text })} className="min-w-0 flex-1 text-left">
          <span className={`block break-words ${n.done ? "text-slate-400 line-through" : ""}`}>{n.text}</span>
          <span className="block text-xs text-slate-500">{when(n.createdAt)}</span>
        </button>
      </li>
    );
  }

  return (
    <section className={`${card} space-y-4`} aria-label="Notatki">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-medium">Notatki</h2>
        {items && <span className="text-sm text-slate-500">{open.length ? `do zrobienia: ${open.length}` : "wszystko zrobione"}</span>}
      </div>
      <p className="text-sm text-slate-500">🎙 Powiedz asystentowi np. „zanotuj: zadzwonić do księgowej, kupić tonery”. Każda myśl to osobny punkt.</p>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
        className="flex gap-2"
      >
        <input value={text} maxLength={300} onChange={(e) => setText(e.target.value)} placeholder="Nowy punkt…" aria-label="Nowy punkt" className={input} />
        <button disabled={busy || !text.trim()} className={btnPrimary}>
          Dodaj
        </button>
      </form>

      {error && <p className="text-sm text-rose-600">{error}</p>}

      {!items ? (
        <p className="text-sm text-slate-500">Wczytuję…</p>
      ) : !items.length ? (
        <p className="text-sm text-slate-500">Nie masz jeszcze notatek.</p>
      ) : (
        <>
          <ul className="space-y-1.5">{open.map(row)}</ul>
          {done.length > 0 && (
            <div>
              <button onClick={() => setShowDone(!showDone)} className="text-sm text-slate-500 underline-offset-2 hover:underline">
                {showDone ? "Ukryj zrobione" : `Pokaż zrobione (${done.length})`}
              </button>
              {showDone && <ul className="mt-2 space-y-1.5">{done.map(row)}</ul>}
            </div>
          )}
        </>
      )}
    </section>
  );
}
