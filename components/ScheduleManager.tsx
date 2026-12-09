"use client";
import { useEffect, useState } from "react";
import { deviceLabel, getJson, getSession, send } from "@/lib/client/api";

type Slot = { id: string; label: string; time: string; days: number[]; enabled: boolean; type: "full" | "calendar" | "new_mail"; windowHours: number };

const DAYS = ["pn", "wt", "śr", "cz", "pt", "sb", "nd"];
const TYPES: Record<Slot["type"], string> = { full: "Pełny", calendar: "Sam kalendarz", new_mail: "Tylko nowe maile" };
const card = "rounded-3xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70";
const input = "rounded-lg border border-slate-300 bg-transparent px-2 py-1 dark:border-slate-700";
const btn = "rounded-xl border border-slate-300 px-3 py-1.5 text-sm dark:border-slate-700";

function SlotForm({ initial, onSave, onCancel }: { initial: Omit<Slot, "id">; onSave: (s: Omit<Slot, "id">) => void; onCancel?: () => void }) {
  const [s, setS] = useState(initial);
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <input value={s.label} onChange={(e) => setS({ ...s, label: e.target.value })} placeholder="Nazwa, np. Poranny" className={`${input} w-40`} />
        <input type="time" value={s.time} onChange={(e) => setS({ ...s, time: e.target.value })} className={input} />
        <select value={s.type} onChange={(e) => setS({ ...s, type: e.target.value as Slot["type"] })} className={input}>
          {Object.entries(TYPES).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-wrap gap-1">
        {DAYS.map((d, i) => {
          const on = s.days.includes(i + 1);
          return (
            <button
              key={d}
              type="button"
              onClick={() => setS({ ...s, days: on ? s.days.filter((x) => x !== i + 1) : [...s.days, i + 1] })}
              className={`rounded-lg px-2 py-1 ${on ? "bg-indigo-700 text-white" : "border border-slate-300 dark:border-slate-700"}`}
            >
              {d}
            </button>
          );
        })}
      </div>
      {s.type === "full" && (
        <label className="flex items-center gap-2">
          Maile z ostatnich
          <input type="number" min={1} max={72} value={s.windowHours} onChange={(e) => setS({ ...s, windowHours: Number(e.target.value) })} className={`${input} w-16`} />
          godzin
        </label>
      )}
      <div className="flex gap-2">
        <button type="button" onClick={() => onSave(s)} disabled={!s.label.trim() || !s.days.length} className="rounded-xl bg-indigo-700 px-3 py-1.5 text-white disabled:opacity-50">
          Zapisz
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className={btn}>
            Anuluj
          </button>
        )}
      </div>
    </div>
  );
}

export function ScheduleManager() {
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    getJson<{ slots: Slot[] }>("/api/slots").then((r) => setSlots(r.ok ? r.data.slots : []));
  }, []);

  async function save(id: string | null, body: Omit<Slot, "id">) {
    const s = await getSession();
    if (!s) return setNote("Sesja wygasła. Odśwież stronę.");
    const r = id ? await send<{ slot: Slot }>("PATCH", `/api/slots/${id}`, s.csrfToken, body) : await send<{ slot: Slot }>("POST", "/api/slots", s.csrfToken, body);
    if (!r.ok) return setNote("Nie udało się zapisać (sprawdź godzinę, dni i nazwę).");
    setSlots((cur) => (id ? (cur ?? []).map((x) => (x.id === id ? r.data.slot : x)) : [...(cur ?? []), r.data.slot]));
    setEditing(null);
    setNote("Zapisano.");
  }

  async function remove(id: string) {
    const s = await getSession();
    if (!s) return;
    await send("DELETE", `/api/slots/${id}`, s.csrfToken);
    setSlots((cur) => (cur ?? []).filter((x) => x.id !== id));
  }

  if (!slots) return <p className="text-slate-500">Wczytuję…</p>;
  return (
    <section className={card}>
      <h2 className="font-medium">Godziny briefów</h2>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">Brief zaczyna się pisać kilka minut przed wybraną godziną (czas polski) i przychodzi jako powiadomienie.</p>
      <ul className="mt-4 space-y-4">
        {slots.map((slot) =>
          editing === slot.id ? (
            <li key={slot.id}>
              <SlotForm initial={slot} onSave={(b) => save(slot.id, b)} onCancel={() => setEditing(null)} />
            </li>
          ) : (
            <li key={slot.id} className="flex flex-wrap items-center gap-3 text-sm">
              <span className="text-lg tabular-nums">{slot.time}</span>
              <span>
                <b>{slot.label}</b> · {TYPES[slot.type]} · {slot.days.length === 7 ? "codziennie" : slot.days.map((d) => DAYS[d - 1]).join(", ")}
              </span>
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={slot.enabled} onChange={() => save(slot.id, { ...slot, enabled: !slot.enabled })} /> włączony
              </label>
              <button onClick={() => setEditing(slot.id)} className={btn}>
                Zmień
              </button>
              <button onClick={() => remove(slot.id)} className={`${btn} text-red-700 dark:text-red-400`}>
                Usuń
              </button>
            </li>
          ),
        )}
      </ul>
      <div className="mt-6">
        {editing === "new" ? (
          <SlotForm initial={{ label: "Poranny", time: "07:00", days: [1, 2, 3, 4, 5], enabled: true, type: "full", windowHours: 24 }} onSave={(b) => save(null, b)} onCancel={() => setEditing(null)} />
        ) : (
          <button onClick={() => setEditing("new")} className={btn}>
            Dodaj godzinę
          </button>
        )}
      </div>
      {note && <p className="mt-3 text-sm">{note}</p>}
    </section>
  );
}

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

type Device = { id: string; deviceLabel: string; lastOkAt: string | null };

export function PushManager() {
  const [state, setState] = useState<"loading" | "unsupported" | "unconfigured" | "off" | "on" | "denied">("loading");
  const [devices, setDevices] = useState<Device[]>([]);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) return setState("unsupported");
      const key = await getJson<{ publicKey: string | null }>("/api/push/vapid-key");
      if (!key.data.publicKey) return setState("unconfigured");
      if (Notification.permission === "denied") return setState("denied");
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      setState(sub ? "on" : "off");
      const d = await getJson<{ subscriptions: Device[] }>("/api/push/subscriptions");
      if (d.ok) setDevices(d.data.subscriptions);
    })();
  }, []);

  async function enable() {
    const s = await getSession();
    if (!s) return setNote("Sesja wygasła. Odśwież stronę.");
    const perm = await Notification.requestPermission();
    if (perm !== "granted") return setState("denied");
    const key = await getJson<{ publicKey: string }>("/api/push/vapid-key");
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key.data.publicKey) });
    const json = sub.toJSON();
    const r = await send("POST", "/api/push/subscriptions", s.csrfToken, { endpoint: json.endpoint, keys: json.keys, deviceLabel: deviceLabel() });
    setState(r.ok ? "on" : "off");
    setNote(r.ok ? "Powiadomienia włączone na tym urządzeniu." : "Nie udało się zapisać subskrypcji.");
  }

  async function disable() {
    const s = await getSession();
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub && s) await send("DELETE", "/api/push/subscriptions", s.csrfToken, { endpoint: sub.endpoint });
    await sub?.unsubscribe();
    setState("off");
  }

  async function test() {
    const s = await getSession();
    if (!s) return;
    const r = await send<{ sent: number }>("POST", "/api/push/test", s.csrfToken);
    setNote(r.ok ? `Wysłano na ${r.data.sent} urządzeń. Powiadomienie powinno pojawić się za chwilę.` : "Nie udało się wysłać.");
  }

  return (
    <section className={card}>
      <h2 className="font-medium">Powiadomienia</h2>
      {state === "loading" && <p className="mt-2 text-sm text-slate-500">Sprawdzam…</p>}
      {state === "unsupported" && <p className="mt-2 text-sm">Ta przeglądarka nie obsługuje powiadomień. Na Androidzie użyj Chrome z aplikacją zainstalowaną na ekranie głównym.</p>}
      {state === "unconfigured" && <p className="mt-2 text-sm">Powiadomienia nie są jeszcze skonfigurowane na serwerze (klucze VAPID, patrz README).</p>}
      {state === "denied" && <p className="mt-2 text-sm">Powiadomienia są zablokowane w ustawieniach przeglądarki dla tej strony. Odblokuj je i odśwież stronę.</p>}
      {(state === "off" || state === "on") && (
        <div className="mt-3 flex flex-wrap gap-2">
          {state === "off" ? (
            <button onClick={enable} className="rounded-xl bg-indigo-700 px-3 py-1.5 text-sm text-white">
              Włącz na tym urządzeniu
            </button>
          ) : (
            <button onClick={disable} className={btn}>
              Wyłącz na tym urządzeniu
            </button>
          )}
          <button onClick={test} className={btn}>
            Wyślij testowe
          </button>
        </div>
      )}
      {devices.length > 0 && (
        <p className="mt-3 text-sm text-slate-600 dark:text-slate-400">Urządzenia z powiadomieniami: {devices.map((d) => d.deviceLabel).join(", ")}</p>
      )}
      {note && <p className="mt-3 text-sm">{note}</p>}
    </section>
  );
}
