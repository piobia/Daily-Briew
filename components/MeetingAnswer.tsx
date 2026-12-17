"use client";
import { useState } from "react";
import { fileSize } from "@/lib/meeting/agenda-client";
import type { PublicMeeting } from "@/lib/meeting/request";

const TZ = "Europe/Warsaw";
const hm = (iso: string) => new Intl.DateTimeFormat("pl-PL", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
const dayKey = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(iso));
const dayName = (iso: string) => new Date(iso).toLocaleDateString("pl-PL", { timeZone: TZ, weekday: "long", day: "numeric", month: "long" });

/** Zaznaczanie pasujących godzin przez osobę zaproszoną. Widzi tylko wolne godziny organizatora. */
export function MeetingAnswer({ token, meeting }: { token: string; meeting: PublicMeeting }) {
  const [picked, setPicked] = useState<string[]>(meeting.picked.map((p) => p.start));
  const [note, setNote] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">(meeting.status === "booked" ? "done" : "idle");

  const groups: [string, string[]][] = [];
  for (const s of meeting.offered) {
    const k = dayKey(s.start);
    const g = groups.at(-1);
    if (g && g[0] === k) g[1].push(s.start);
    else groups.push([k, [s.start]]);
  }

  async function submit() {
    setState("busy");
    const res = await fetch(`/api/public/meeting/${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ picked, note: note.trim() || null }),
    });
    setState(res.ok ? "done" : "error");
  }

  if (meeting.status === "booked" && meeting.booked) return <BookedView token={token} meeting={meeting} booked={meeting.booked} />;

  if (state === "done")
    return (
      <div className="rounded-3xl border border-emerald-200 bg-emerald-50 p-6 text-center dark:border-emerald-900 dark:bg-emerald-950/40">
        <h1 className="text-xl font-semibold">Dziękujemy!</h1>
        <p className="mt-2 text-slate-700 dark:text-slate-300">
          {meeting.status === "booked" ? "Termin jest już umówiony. Potwierdzenie przyszło mailem." : `${meeting.from} wybierze jeden z zaznaczonych terminów i potwierdzi go mailem.`}
        </p>
      </div>
    );

  return (
    <div className="space-y-5">
      <div className="rounded-3xl border border-slate-200 bg-white/80 p-6 dark:border-slate-800 dark:bg-slate-900/70">
        <p className="text-sm text-slate-500">{meeting.from} prosi o wybór terminu</p>
        <h1 className="mt-1 text-2xl font-semibold">{meeting.title}</h1>
        <p className="mt-1 text-slate-600 dark:text-slate-400">
          {meeting.minutes} min · zaznacz wszystkie godziny, które Ci pasują (czas polski)
        </p>
        {meeting.agenda && <p className="mt-3 whitespace-pre-line rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-800/60">{meeting.agenda}</p>}
        {meeting.file && (
          <a href={`/api/public/meeting/${encodeURIComponent(token)}/agenda`} className="mt-3 inline-flex items-center gap-2 text-sm text-indigo-700 underline dark:text-indigo-300">
            📎 {meeting.file.name} ({fileSize(meeting.file.size)})
          </a>
        )}
      </div>
      {!groups.length && <p className="text-center text-slate-500">Wszystkie proponowane terminy już minęły.</p>}
      {groups.map(([k, starts]) => (
        <div key={k}>
          <p className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">{dayName(starts[0])}</p>
          <div className="flex flex-wrap gap-2">
            {starts.map((s) => {
              const on = picked.includes(s);
              return (
                <button
                  key={s}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setPicked((p) => (on ? p.filter((x) => x !== s) : [...p, s]))}
                  className={`rounded-xl border-2 px-4 py-2 tabular-nums transition ${on ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-300 dark:border-slate-700"}`}
                >
                  {hm(s)}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <label className="block text-sm">
        Wiadomość (opcjonalnie)
        <textarea value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} rows={2} className="mt-1 w-full rounded-xl border border-slate-300 bg-transparent p-2 dark:border-slate-700" />
      </label>
      {state === "error" && <p className="text-rose-700 dark:text-rose-400">Nie udało się wysłać. Spróbuj jeszcze raz.</p>}
      <button onClick={() => void submit()} disabled={!picked.length || state === "busy"} className="w-full rounded-2xl bg-indigo-700 py-4 text-lg font-semibold text-white disabled:opacity-40">
        {state === "busy" ? "Wysyłam…" : `Wyślij (${picked.length})`}
      </button>
      <p className="text-center text-xs text-slate-500">Widzisz tylko wolne godziny organizatora. Twoja odpowiedź trafia wyłącznie do niego.</p>
    </div>
  );
}

const range = (r: { start: string; end: string }) => `${dayName(r.start)}, ${hm(r.start)}–${hm(r.end)}`;

/** Umówione spotkanie: termin i „Poproś o inny termin” (z wolnych godzin organizatora). Zmienia go tylko organizator. */
function BookedView({ token, meeting, booked }: { token: string; meeting: PublicMeeting; booked: { start: string; end: string } }) {
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "sent" | "error">(meeting.change ? "sent" : "idle");
  const options = meeting.offered.filter((s) => s.start !== booked.start).slice(0, 60);

  async function send() {
    if (!pick) return;
    setState("busy");
    const res = await fetch(`/api/public/meeting/${encodeURIComponent(token)}/change`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ start: pick, note: note.trim() || null }),
    });
    setState(res.ok ? "sent" : "error");
  }

  return (
    <div className="space-y-5">
      <div className="rounded-3xl border border-emerald-200 bg-emerald-50 p-6 dark:border-emerald-900 dark:bg-emerald-950/40">
        <p className="text-sm text-slate-600 dark:text-slate-400">Spotkanie umówione z {meeting.from}</p>
        <h1 className="mt-1 text-2xl font-semibold">{meeting.title}</h1>
        <p className="mt-2 text-lg">{range(booked)}</p>
      </div>
      {state === "sent" ? (
        <p className="rounded-2xl bg-amber-50 p-4 text-amber-900 dark:bg-amber-950/40 dark:text-amber-100" role="status">
          Prośba o zmianę terminu{meeting.change ? ` (${range(meeting.change)})` : ""} czeka na decyzję organizatora. Do tego czasu obowiązuje obecny termin.
        </p>
      ) : !open ? (
        <button type="button" onClick={() => setOpen(true)} disabled={!options.length} className="w-full rounded-2xl border border-slate-300 py-3 font-medium disabled:opacity-40 dark:border-slate-700">
          {options.length ? "Poproś o inny termin" : "Brak innych wolnych terminów"}
        </button>
      ) : (
        <div className="space-y-4 rounded-3xl border border-slate-200 bg-white/80 p-5 dark:border-slate-800 dark:bg-slate-900/70">
          <h2 className="text-lg font-semibold">Poproś o inny termin</h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">Wolne godziny organizatora. Termin zmieni się dopiero, gdy organizator zatwierdzi prośbę.</p>
          <div className="flex flex-wrap gap-2">
            {options.map((s) => (
              <button key={s.start} type="button" aria-pressed={pick === s.start} onClick={() => setPick(s.start)} className={`rounded-xl border-2 px-3 py-2 text-sm transition ${pick === s.start ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-300 dark:border-slate-700"}`}>
                {dayName(s.start).split(",")[0]} {new Date(s.start).toLocaleDateString("pl-PL", { timeZone: TZ, day: "numeric", month: "short" })}, {hm(s.start)}
              </button>
            ))}
          </div>
          <label className="block text-sm">
            Wiadomość do organizatora (opcjonalnie)
            <textarea value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} rows={2} className="mt-1 w-full rounded-xl border border-slate-300 bg-transparent p-2 dark:border-slate-700" />
          </label>
          {state === "error" && <p className="text-rose-700 dark:text-rose-400">Nie udało się wysłać. Spróbuj jeszcze raz.</p>}
          <button type="button" onClick={() => void send()} disabled={!pick || state === "busy"} className="w-full rounded-2xl bg-indigo-700 py-3 font-semibold text-white disabled:opacity-40">
            {state === "busy" ? "Wysyłam…" : "Wyślij prośbę"}
          </button>
        </div>
      )}
    </div>
  );
}
