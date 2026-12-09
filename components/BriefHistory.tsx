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

export function BriefHistory() {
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
  if (!items.length) return <p>Historia jest pusta. Kliknij „Brief teraz” na stronie głównej.</p>;
  return (
    <div className="space-y-3">
      <ul className="divide-y divide-slate-200 dark:divide-slate-800">
        {items.map((b) => (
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
      {next && (
        <button onClick={more} className="rounded-xl border border-slate-300 px-4 py-2 dark:border-slate-700">
          Starsze
        </button>
      )}
    </div>
  );
}
