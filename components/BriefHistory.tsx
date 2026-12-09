"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { getJson } from "@/lib/client/api";

type Item = {
  id: string;
  createdAt: string;
  status: "queued" | "generating" | "done" | "failed";
  trigger: "manual" | "slot";
  source: "model" | "fallback" | null;
  headline: string | null;
  actionCount: number;
  eventCount: number;
  mailCount: number;
};

const when = (iso: string) =>
  new Date(iso).toLocaleString("pl-PL", { timeZone: "Europe/Warsaw", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const STATUS: Record<Item["status"], string> = { queued: "w kolejce", generating: "w trakcie", done: "", failed: "nieudany" };

/** Lista briefów. Z `limit`: tylko najnowsze i link „Pokaż więcej” do pełnej historii. */
export function BriefHistory({ limit }: { limit?: number } = {}) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [next, setNext] = useState<string | null>(null);

  useEffect(() => {
    getJson<{ items: Item[]; next: string | null }>("/api/briefs").then((r) => {
      setItems(r.ok ? r.data.items : []);
      setNext(r.ok ? r.data.next : null);
    });
  }, []);

  async function more() {
    if (!next) return;
    const r = await getJson<{ items: Item[]; next: string | null }>(`/api/briefs?przed=${next}`);
    if (!r.ok) return;
    setItems((cur) => [...(cur ?? []), ...r.data.items]);
    setNext(r.data.next);
  }

  if (!items) return <p className="text-slate-500">Wczytuję…</p>;
  if (!items.length) return <p className="text-slate-600 dark:text-slate-400">Jeszcze nie ma briefu. Kliknij „Brief teraz”.</p>;
  const shown = limit ? items.slice(0, limit) : items;
  const hasMore = limit ? items.length > limit || !!next : !!next;
  return (
    <div className="space-y-3">
      <ul className="divide-y divide-slate-200 dark:divide-slate-800">
        {shown.map((b) => (
          <li key={b.id} className="py-3">
            <Link href={`/brief/${b.id}`} className="block">
              <p className="text-sm text-slate-500">
                {when(b.createdAt)}
                {b.trigger === "manual" ? " · ręczny" : ""}
                {b.source === "fallback" ? " · awaryjny" : ""}
                {STATUS[b.status] ? ` · ${STATUS[b.status]}` : ""}
              </p>
              <p>{b.headline ?? "(bez podsumowania)"}</p>
              {b.status === "done" && (
                <p className="text-sm text-slate-500">
                  {b.actionCount} do załatwienia · {b.eventCount} wydarzeń · {b.mailCount} maili
                </p>
              )}
            </Link>
          </li>
        ))}
      </ul>
      {hasMore &&
        (limit ? (
          <Link href="/historia" className="inline-block text-sm font-medium text-indigo-700 hover:underline dark:text-indigo-300">
            Pokaż więcej briefów →
          </Link>
        ) : (
          <button onClick={more} className="rounded-xl border border-slate-300 px-4 py-2 dark:border-slate-700">
            Starsze
          </button>
        ))}
    </div>
  );
}
