"use client";
import { useEffect, useRef, useState } from "react";
import { getJson, getSession, send } from "@/lib/client/api";

type Model = "claude-opus-5-5" | "claude-sonnet-5-5";
const OPTIONS: { id: Model; label: string; hint: string }[] = [
  { id: "claude-opus-5-5", label: "Opus", hint: "najmądrzejszy" },
  { id: "claude-sonnet-5-5", label: "Sonnet", hint: "szybszy i tańszy" },
];

/** Przełącznik modelu asystenta przy pasku „Asystent”. Zapis od razu, bez przycisku „Zapisz”. */
export function AssistantModelSwitch() {
  const [model, setModel] = useState<Model | null>(null);
  const [busy, setBusy] = useState(false);
  const csrf = useRef("");

  useEffect(() => {
    getJson<{ settings?: { assistantModel?: Model } }>("/api/settings").then((r) => r.ok && setModel(r.data.settings?.assistantModel ?? "claude-opus-5-5"));
  }, []);

  async function pick(m: Model) {
    if (m === model || busy) return;
    const prev = model;
    setModel(m);
    setBusy(true);
    if (!csrf.current) csrf.current = (await getSession())?.csrfToken ?? "";
    const r = await send("PATCH", "/api/settings", csrf.current, { assistantModel: m });
    setBusy(false);
    if (!r.ok) setModel(prev);
  }

  if (!model) return null;
  return (
    <div role="radiogroup" aria-label="Model asystenta" className="flex shrink-0 rounded-full border border-slate-300 p-0.5 text-xs dark:border-slate-700">
      {OPTIONS.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={model === o.id}
          title={`${o.label}: ${o.hint}`}
          disabled={busy}
          onClick={() => void pick(o.id)}
          className={`rounded-full px-2.5 py-1 font-medium transition ${model === o.id ? "bg-indigo-700 text-white" : "text-slate-600 dark:text-slate-400"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
