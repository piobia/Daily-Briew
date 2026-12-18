"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { getJson, getSession, send } from "@/lib/client/api";

type Status = "queued" | "generating" | "done" | "failed";

const LABELS: Record<Status, string> = {
  queued: "Czekam w kolejce…",
  generating: "Zbieram maile i kalendarz, Claude pisze brief…",
  done: "Gotowe.",
  failed: "Nie udało się.",
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Przycisk „Brief teraz”: kolejkuje brief i co 2 sekundy sprawdza jego stan. */
export function BriefNow() {
  const router = useRouter();
  const [state, setState] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function start() {
    setBusy(true);
    setState("Uruchamiam…");
    const s = await getSession();
    if (!s) {
      setState("Sesja wygasła. Odśwież stronę i zaloguj się.");
      setBusy(false);
      return;
    }
    setState(LABELS.generating);
    const r = await send<{ briefId?: string; queued?: boolean }>("POST", "/api/briefs/now", s.csrfToken);
    const id = r.data.briefId;
    if (!id) {
      // Generowanie w żądaniu mogło przekroczyć 60 s Hostingu; brief i tak powstaje.
      setState(
        r.status === 429 && (r.data as { error?: string }).error === "daily-limit"
          ? "Na dziś limit briefów jest wyczerpany. Wróci jutro."
          : r.status === 504
            ? "To trwa dłużej niż zwykle. Za chwilę zajrzyj do historii."
            : "Nie udało się uruchomić briefu. Spróbuj ponownie za minutę.",
      );
      setBusy(false);
      return;
    }
    for (let i = 0; i < 150; i++) {
      const b = await getJson<{ brief?: { status: Status } }>(`/api/briefs/${id}`);
      const st = b.data.brief?.status;
      if (st === "done") return router.push(`/brief/${id}`);
      if (st === "failed") {
        setState(LABELS.failed);
        setBusy(false);
        return;
      }
      if (st) setState(LABELS[st]);
      await sleep(2000);
    }
    setState("To trwa dłużej niż zwykle. Brief pojawi się w historii.");
    setBusy(false);
  }

  return (
    <div>
      <button onClick={start} disabled={busy} className="rounded-xl bg-indigo-700 px-4 py-2 text-white disabled:opacity-50">
        Brief teraz
      </button>
      {state && <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">{state}</p>}
    </div>
  );
}
