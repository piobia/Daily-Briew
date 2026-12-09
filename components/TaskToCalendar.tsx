"use client";
import { useState } from "react";
import { getSession, send } from "@/lib/client/api";
import { suggestCommand } from "@/lib/client/speech";

type ActionView = { id: string; summary: string; status: string; result: string | null };

/** Przycisk „Do kalendarza” przy zadaniu z maila: najpierw propozycja, zapis dopiero po „Dodaj”. */
export function TaskToCalendar({ briefId, refName, date, from, ask }: { briefId: string; refName: string; date: string | null; from: string; ask: string }) {
  const [action, setAction] = useState<ActionView | null>(null);
  const [state, setState] = useState<"idle" | "busy" | "done" | "rejected">("idle");
  const [msg, setMsg] = useState<string | null>(null);

  async function propose() {
    // Bez daty: niech asystent zaproponuje termin (polecenie trafia do pola asystenta).
    if (!date) return suggestCommand(`Zaplanuj w kalendarzu: ${from}, ${ask}`);
    setState("busy");
    setMsg(null);
    const csrf = (await getSession())?.csrfToken ?? "";
    const r = await send<{ action: ActionView | null; note: string | null }>("POST", `/api/briefs/${briefId}/task`, csrf, { ref: refName });
    setState("idle");
    if (!r.ok) return setMsg("Nie udało się.");
    if (!r.data.action) return setMsg(r.data.note ?? "Nie udało się.");
    setAction(r.data.action);
  }

  async function decide(yes: boolean) {
    if (!action) return;
    setState("busy");
    const csrf = (await getSession())?.csrfToken ?? "";
    const r = await send<{ state?: string; action: ActionView }>("POST", `/api/actions/${action.id}/${yes ? "confirm" : "reject"}`, csrf, yes ? { step: 0 } : undefined);
    if (!r.ok) {
      setState("idle");
      return setMsg("Nie udało się. Propozycja mogła wygasnąć (5 minut).");
    }
    setState(yes ? (r.data.state === "done" ? "done" : "idle") : "rejected");
    if (yes && r.data.state !== "done") setMsg(r.data.action.result ?? "Nie udało się.");
    setAction(null);
  }

  if (state === "done") return <p className="mt-1 text-sm text-emerald-700 dark:text-emerald-400">✓ Dodano do kalendarza.</p>;
  if (state === "rejected") return null;
  return (
    <div className="mt-1">
      {action ? (
        <div className="rounded-xl border border-indigo-300 p-3 text-sm dark:border-indigo-800">
          <p>{action.summary}</p>
          <div className="mt-2 flex gap-2">
            <button onClick={() => void decide(true)} disabled={state === "busy"} className="rounded-lg bg-indigo-700 px-3 py-1 text-white disabled:opacity-50">
              Dodaj
            </button>
            <button onClick={() => void decide(false)} disabled={state === "busy"} className="rounded-lg border border-slate-300 px-3 py-1 dark:border-slate-700">
              Nie
            </button>
          </div>
        </div>
      ) : (
        <button onClick={() => void propose()} disabled={state === "busy"} className="text-sm font-medium text-indigo-700 hover:underline disabled:opacity-50 dark:text-indigo-300">
          📅 {date ? "Do kalendarza" : "Zaplanuj"}
        </button>
      )}
      {msg && <p className="mt-1 text-sm text-amber-700 dark:text-amber-400">{msg}</p>}
    </div>
  );
}
