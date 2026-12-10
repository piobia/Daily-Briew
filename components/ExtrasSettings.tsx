"use client";
import { useEffect, useState } from "react";
import { getJson, getSession, send } from "@/lib/client/api";

type Extras = {
  followUp: { enabled: boolean; days: number; time: string };
  meetingNote: { enabled: boolean; minutes: number };
  weekly: { enabled: boolean; time: string };
};

const card =
  "rounded-3xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70";
const input =
  "rounded-lg border border-slate-300 bg-transparent px-2 py-1 dark:border-slate-700";

function Toggle({
  on,
  onChange,
  label,
}: {
  on: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`relative h-7 w-12 shrink-0 rounded-full transition ${on ? "bg-indigo-700" : "bg-slate-300 dark:bg-slate-700"}`}
    >
      <span
        className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition ${on ? "left-6" : "left-1"}`}
      />
    </button>
  );
}

/** Przypomnienia z harmonogramu: maile bez odpowiedzi, notatka przed spotkaniem, brief tygodniowy. */
export function ExtrasSettings() {
  const [ex, setEx] = useState<Extras | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    getJson<{ settings: { extras: Extras } }>("/api/settings").then(
      (r) => r.ok && setEx(r.data.settings.extras),
    );
  }, []);

  async function save(next: Extras) {
    setEx(next);
    setMsg(null);
    const csrf = (await getSession())?.csrfToken ?? "";
    const r = await send("PATCH", "/api/settings", csrf, { extras: next });
    setMsg(r.ok ? "Zapisano." : "Nie udało się zapisać.");
  }

  if (!ex) return null;
  return (
    <section className={`${card} space-y-5 text-sm`}>
      <div>
        <h2 className="text-base font-medium">Przypomnienia</h2>
        <p className="text-slate-500">
          Przychodzą jako powiadomienia na telefon. Bez tematów maili i tytułów
          spotkań na ekranie blokady.
        </p>
      </div>

      <div className="flex items-start gap-3">
        <Toggle
          on={ex.followUp.enabled}
          onChange={(v) =>
            save({ ...ex, followUp: { ...ex.followUp, enabled: v } })
          }
          label="Maile bez odpowiedzi"
        />
        <div className="space-y-2">
          <p className="font-medium">Maile bez odpowiedzi</p>
          <p className="text-slate-500">
            Raz dziennie, gdy ważny mail czeka na Twoją odpowiedź.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            po
            <select
              value={ex.followUp.days}
              onChange={(e) =>
                save({
                  ...ex,
                  followUp: { ...ex.followUp, days: Number(e.target.value) },
                })
              }
              className={input}
            >
              {[1, 2, 3, 4, 5, 7, 10, 14].map((d) => (
                <option key={d} value={d}>
                  {d} {d === 1 ? "dniu" : "dniach"}
                </option>
              ))}
            </select>
            o godzinie
            <input
              type="time"
              value={ex.followUp.time}
              onChange={(e) =>
                e.target.value &&
                save({
                  ...ex,
                  followUp: { ...ex.followUp, time: e.target.value },
                })
              }
              className={input}
            />
          </div>
        </div>
      </div>

      <div className="flex items-start gap-3">
        <Toggle
          on={ex.meetingNote.enabled}
          onChange={(v) =>
            save({ ...ex, meetingNote: { ...ex.meetingNote, enabled: v } })
          }
          label="Notatka przed spotkaniem"
        />
        <div className="space-y-2">
          <p className="font-medium">Notatka przed spotkaniem</p>
          <p className="text-slate-500">
            Krótka notatka głosowa: z kim, czego dotyczyły ostatnie maile, co
            przygotować.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={ex.meetingNote.minutes}
              onChange={(e) =>
                save({
                  ...ex,
                  meetingNote: {
                    ...ex.meetingNote,
                    minutes: Number(e.target.value),
                  },
                })
              }
              className={input}
            >
              {[5, 10, 15, 20, 30].map((m) => (
                <option key={m} value={m}>
                  {m} min
                </option>
              ))}
            </select>
            przed spotkaniem
          </div>
        </div>
      </div>

      <div className="flex items-start gap-3">
        <Toggle
          on={ex.weekly.enabled}
          onChange={(v) =>
            save({ ...ex, weekly: { ...ex.weekly, enabled: v } })
          }
          label="Brief tygodniowy"
        />
        <div className="space-y-2">
          <p className="font-medium">Brief tygodniowy</p>
          <p className="text-slate-500">
            W piątek: podsumowanie maili z tygodnia i plan na przyszły tydzień.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            w piątek o
            <input
              type="time"
              value={ex.weekly.time}
              onChange={(e) =>
                e.target.value &&
                save({ ...ex, weekly: { ...ex.weekly, time: e.target.value } })
              }
              className={input}
            />
          </div>
        </div>
      </div>
      {msg && <p className="text-slate-500">{msg}</p>}
    </section>
  );
}
