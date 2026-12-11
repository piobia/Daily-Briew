"use client";
import { useEffect, useState } from "react";
import { getJson } from "@/lib/client/api";
import { card } from "./Ui";

type Timing = {
  id: string;
  createdAt: string;
  sttMode: "local" | "server" | "typed";
  sttMs: number | null;
  requestMs: number | null;
  prepMs: number | null;
  modelMs: number[];
  toolsMs: number | null;
  saveMs: number | null;
  ttsMs: number | null;
  totalMs: number | null;
  cold: boolean;
  model: string;
  steps: number;
};

const sec = (ms: number | null | undefined) => (ms === null || ms === undefined ? "–" : `${(ms / 1000).toFixed(1)} s`);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

/** Czasy ostatnich odpowiedzi asystenta: gdzie ucieka czas między końcem mówienia a pierwszym słowem odpowiedzi. */
export function AssistantTimings() {
  const [items, setItems] = useState<Timing[] | null>(null);
  useEffect(() => {
    getJson<{ items: Timing[] }>("/api/timings").then((r) => setItems(r.ok ? r.data.items : []));
  }, []);

  const parts = items?.length
    ? [
        { label: "Rozpoznanie mowy", ms: median(items.flatMap((t) => (t.sttMs === null ? [] : [t.sttMs]))) },
        { label: "Przygotowanie (kalendarz)", ms: median(items.flatMap((t) => (t.prepMs === null ? [] : [t.prepMs]))) },
        { label: "Myślenie modelu", ms: median(items.map((t) => sum(t.modelMs))) },
        { label: "Google i notatki", ms: median(items.flatMap((t) => (t.toolsMs === null ? [] : [t.toolsMs]))) },
        { label: "Sieć i zapis", ms: median(items.flatMap((t) => (t.requestMs === null ? [] : [Math.max(0, t.requestMs - (t.prepMs ?? 0) - sum(t.modelMs) - (t.toolsMs ?? 0))]))) },
        { label: "Lektor (do pierwszego dźwięku)", ms: median(items.flatMap((t) => (t.ttsMs === null ? [] : [t.ttsMs]))) },
      ]
    : [];

  return (
    <section className={`${card} space-y-3`}>
      <div>
        <h2 className="font-medium">Czasy odpowiedzi</h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Ile trwa każdy etap od końca Twojej wypowiedzi do pierwszego słowa asystenta. Zapisuje się samo, bez treści rozmów (ostatnie 30 odpowiedzi).
        </p>
      </div>
      {!items ? (
        <p className="text-sm text-slate-500">Wczytuję…</p>
      ) : !items.length ? (
        <p className="text-sm text-slate-500">Jeszcze nic. Porozmawiaj z asystentem i wróć tutaj.</p>
      ) : (
        <>
          <div className="rounded-2xl bg-slate-50 p-3 text-sm dark:bg-slate-800/50">
            <p className="font-medium">Typowo (mediana z {items.length}): czekasz {sec(median(items.flatMap((t) => (t.totalMs === null ? [] : [t.totalMs]))))}</p>
            <ul className="mt-2 space-y-1">
              {parts.map((p) => (
                <li key={p.label} className="flex justify-between gap-3">
                  <span className="text-slate-600 dark:text-slate-400">{p.label}</span>
                  <span className="tabular-nums">{sec(p.ms)}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs tabular-nums">
              <thead className="text-left text-slate-500">
                <tr>
                  <th className="py-1 pr-2 font-normal">Kiedy</th>
                  <th className="py-1 pr-2 font-normal">Razem</th>
                  <th className="py-1 pr-2 font-normal">Mowa</th>
                  <th className="py-1 pr-2 font-normal">Model</th>
                  <th className="py-1 pr-2 font-normal">Google</th>
                  <th className="py-1 pr-2 font-normal">Lektor</th>
                </tr>
              </thead>
              <tbody>
                {items.map((t) => (
                  <tr key={t.id} className="border-t border-slate-200 dark:border-slate-800">
                    <td className="py-1 pr-2">
                      {new Date(t.createdAt).toLocaleTimeString("pl-PL", { timeZone: "Europe/Warsaw", hour: "2-digit", minute: "2-digit" })}
                      {t.cold ? " ❄" : ""}
                    </td>
                    <td className="py-1 pr-2 font-medium">{sec(t.totalMs)}</td>
                    <td className="py-1 pr-2">{t.sttMode === "typed" ? "wpis." : t.sttMode === "local" ? "lokal." : sec(t.sttMs)}</td>
                    <td className="py-1 pr-2">
                      {sec(sum(t.modelMs))}
                      {t.modelMs.length > 1 ? ` (${t.modelMs.length}×)` : ""}
                    </td>
                    <td className="py-1 pr-2">{sec((t.prepMs ?? 0) + (t.toolsMs ?? 0))}</td>
                    <td className="py-1 pr-2">{sec(t.ttsMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-slate-500">❄ = pierwsza odpowiedź po uśpieniu serwera. „lokal.” = mowa rozpoznana na telefonie (bez pomiaru).</p>
        </>
      )}
    </section>
  );
}
