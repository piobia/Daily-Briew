"use client";
import { useEffect, useState } from "react";
import { getJson, getSession, send } from "@/lib/client/api";
import { card } from "./Ui";

type SettingsData = {
  vip: string[];
  exclusions: { senders: string[]; domains: string[]; labels: string[] };
  shortGapMinutes: number;
  model: "claude-sonnet-5-5" | "claude-haiku-5-5";
  retentionDays: number;
  fullContentEnabled: boolean;
  scriptMinutes: number;
};

function lines(s: string) {
  return s
    .split(/[\n,;]+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

const area = "mt-1 w-full rounded-lg border border-slate-300 bg-transparent p-2 text-sm dark:border-slate-700";
const num = "w-16 rounded-lg border border-slate-300 bg-transparent px-2 py-1 dark:border-slate-700";

/** Wspólny formularz: wczytuje ustawienia i zapisuje tylko pola swojej sekcji (PATCH częściowy). */
function useSettingsForm() {
  const [s, setS] = useState<SettingsData | null>(null);
  const [csrf, setCsrf] = useState("");
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    getJson<{ settings: SettingsData }>("/api/settings").then((r) => r.ok && setS(r.data.settings));
    getSession().then((x) => setCsrf(x?.csrfToken ?? ""));
  }, []);
  async function save(patch: Record<string, unknown>) {
    const r = await send<{ settings: SettingsData }>("PATCH", "/api/settings", csrf, patch);
    if (r.ok) setS(r.data.settings);
    setNote(r.ok ? "Zapisano." : "Nie udało się zapisać (sprawdź wartości).");
  }
  return { s, csrf, note, save };
}

function SaveRow({ csrf, note }: { csrf: string; note: string | null }) {
  return (
    <>
      {note && <p className="mt-3 text-sm">{note}</p>}
      <button type="submit" disabled={!csrf} className="mt-4 rounded-xl bg-indigo-700 px-4 py-2 text-white disabled:opacity-50">
        Zapisz
      </button>
    </>
  );
}

/** Konta: VIP i wykluczenia. */
export function FiltersForm() {
  const { s, csrf, note, save } = useSettingsForm();
  if (!s) return null;
  return (
    <form
      action={(form) =>
        save({
          vip: lines(String(form.get("vip"))),
          exclusions: { senders: lines(String(form.get("senders"))), domains: lines(String(form.get("domains"))), labels: lines(String(form.get("labels"))) },
        })
      }
      className={card}
    >
      <h2 className="font-medium">Ważne i wykluczone</h2>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">Jeden wpis w linii. Wielkość liter nie ma znaczenia.</p>
      <label className="mt-4 block text-sm">
        VIP: adresy albo domeny (np. <code>@firma.pl</code>), których maile są zawsze ważne
        <textarea name="vip" rows={3} defaultValue={s.vip.join("\n")} className={area} />
      </label>
      <p className="mt-4 text-sm font-medium">Wykluczone: te maile nigdy nie trafią do Claude ani do Speechify</p>
      <label className="mt-2 block text-sm">
        Nadawcy (adresy)
        <textarea name="senders" rows={3} defaultValue={s.exclusions.senders.join("\n")} className={area} />
      </label>
      <label className="mt-2 block text-sm">
        Domeny (obejmują też subdomeny)
        <textarea name="domains" rows={3} defaultValue={s.exclusions.domains.join("\n")} className={area} />
      </label>
      <label className="mt-2 block text-sm">
        Etykiety Gmaila
        <textarea name="labels" rows={2} defaultValue={s.exclusions.labels.join("\n")} className={area} />
      </label>
      <SaveRow csrf={csrf} note={note} />
    </form>
  );
}

/** Brief: model, długość nagrania, krótkie przerwy, historia i pełna treść ważnych maili. */
export function BriefOptionsForm() {
  const { s, csrf, note, save } = useSettingsForm();
  if (!s) return null;
  return (
    <form
      action={(form) =>
        save({
          model: String(form.get("model")),
          scriptMinutes: Number(form.get("minutes")),
          shortGapMinutes: Number(form.get("gap")),
          retentionDays: Number(form.get("retention")),
          fullContentEnabled: form.get("fullContent") === "on",
        })
      }
      className={card}
    >
      <h2 className="font-medium">Treść briefu</h2>
      <label className="mt-3 flex items-center gap-2 text-sm">
        Model
        <select name="model" defaultValue={s.model} className="rounded-lg border border-slate-300 bg-transparent px-2 py-1 dark:border-slate-700">
          <option value="claude-sonnet-5-5">Claude Sonnet 5.5 (lepszy)</option>
          <option value="claude-haiku-5-5">Claude Haiku 5.5 (tańszy)</option>
        </select>
      </label>
      <label className="mt-3 flex items-center gap-2 text-sm">
        Długość nagrania: około
        <input name="minutes" type="number" min={1} max={10} defaultValue={s.scriptMinutes} className={num} />
        min
      </label>
      <label className="mt-3 flex items-center gap-2 text-sm">
        Krótka przerwa między spotkaniami: poniżej
        <input name="gap" type="number" min={0} max={120} defaultValue={s.shortGapMinutes} className={num} />
        minut
      </label>
      <label className="mt-3 flex items-center gap-2 text-sm">
        Historia briefów:
        <input name="retention" type="number" min={1} max={30} defaultValue={s.retentionDays} className={num} />
        dni
      </label>
      <label className="mt-3 flex items-start gap-2 text-sm">
        <input name="fullContent" type="checkbox" defaultChecked={s.fullContentEnabled} className="mt-1" />
        <span>
          Dla ważnych maili wysyłaj do Claude pełną treść (do 4000 znaków). Bez tego Claude widzi tylko temat, nadawcę i krótki fragment. Konta w
          trybie „tylko metadane” i maile wykluczone nigdy nie wysyłają treści.
        </span>
      </label>
      <SaveRow csrf={csrf} note={note} />
    </form>
  );
}
