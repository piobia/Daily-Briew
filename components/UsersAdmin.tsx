"use client";
import { useEffect, useState } from "react";
import { getJson, getSession, post } from "@/lib/client/api";
import { btnPrimary, btnSecondary, card } from "./Ui";

type Usage = { briefs: number; audioSeconds: number; questions: number };
type Request = { id: string; email: string; firstName: string; lastName: string; phone: string | null; company: string | null; purpose: string | null; createdAt: string };
type Row = {
  id: string;
  email: string;
  name: string | null;
  phone: string | null;
  company: string | null;
  status: "active" | "invited" | "blocked";
  createdAt: string;
  lastActiveAt: string | null;
  linkExpired: boolean;
  usage: Usage;
};
type Data = { config: { open: boolean; maxUsers: number }; seats: { used: number; max: number }; limits: Usage; canSendMail: boolean; requests: Request[]; users: Row[] };
type ActionResult = { ok: boolean; error?: string; mail?: "sent" | "no-sender" | "failed" | null; link?: string | null };

const day = (s: string | null) => (s ? new Date(s).toLocaleDateString("pl-PL", { timeZone: "Europe/Warsaw", day: "numeric", month: "short", year: "numeric" }) : "nigdy");
const STATUS: Record<Row["status"], string> = { active: "aktywne", invited: "czeka na link z maila", blocked: "zablokowane" };
const MAIL: Record<string, string> = {
  sent: "Mail wysłany.",
  "no-sender": "Nie wysłałem maila: żadne Twoje konto Google nie ma uprawnienia wysyłania (Konta → Podłącz ponownie przy wysyłaniu). Przekaż link poniżej inną drogą.",
  failed: "Nie udało się wysłać maila. Przekaż link poniżej inną drogą.",
};

/** Panel właściciela: wnioski o konto, konta innych osób, blokowanie, liczba miejsc. Bez danych z poczty. */
export function UsersAdmin() {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; link?: string | null } | null>(null);
  const [maxUsers, setMaxUsers] = useState("");
  const [notifyReject, setNotifyReject] = useState(true);

  const load = () =>
    getJson<Data>("/api/admin/users").then((r) => {
      if (!r.ok) return setFailed(true);
      setData(r.data);
      setMaxUsers(String(r.data.config.maxUsers));
    });
  useEffect(() => {
    void load();
  }, []);

  async function act(key: string, body: Record<string, unknown>, ok: (r: ActionResult) => string) {
    setBusy(key);
    setNote(null);
    const csrf = (await getSession())?.csrfToken ?? "";
    const r = await post<ActionResult>("/api/admin/users", csrf, body);
    setBusy(null);
    if (!r.ok) setNote({ text: "Nie udało się. Spróbuj jeszcze raz." });
    else if (!r.data.ok) setNote({ text: r.data.error === "full" ? "Brak wolnych miejsc. Zwiększ liczbę miejsc albo zablokuj nieużywane konto." : "Tego już nie ma (odśwież)." });
    else setNote({ text: ok(r.data), link: r.data.link });
    void load();
  }

  if (failed) return <p className="text-sm text-rose-700">Nie udało się wczytać listy.</p>;
  if (!data) return <p className="text-sm text-slate-500">Wczytuję…</p>;
  const { config, seats, limits } = data;

  return (
    <div className="space-y-5">
      {note && (
        <div className="rounded-2xl border border-indigo-200 bg-indigo-50 p-3 text-sm dark:border-indigo-900 dark:bg-indigo-950/40" role="status">
          <p>{note.text}</p>
          {note.link && (
            <p className="mt-2 break-all rounded-lg bg-white p-2 font-mono text-xs dark:bg-slate-900">
              {note.link}{" "}
              <button className="ml-1 underline" onClick={() => void navigator.clipboard.writeText(note.link!)}>
                Kopiuj
              </button>
            </p>
          )}
        </div>
      )}

      <section className={card}>
        <h2 className="text-lg font-medium">Zakładanie kont</h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Zajęte miejsca: <b>{seats.used}</b> z {seats.max}. Gdy miejsc brak, formularz nie przyjmuje wniosków.
        </p>
        <label className="mt-3 flex items-center gap-3 text-sm">
          <input
            type="checkbox"
            className="h-5 w-5"
            checked={config.open}
            disabled={busy !== null}
            onChange={(e) => void act("config", { action: "config", open: e.target.checked, maxUsers: config.maxUsers }, () => (e.target.checked ? "Przyjmowanie wniosków włączone." : "Przyjmowanie wniosków wyłączone."))}
          />
          <span>
            <b>Przyjmowanie wniosków</b> (przycisk „Załóż konto” na ekranie logowania)
          </span>
        </label>
        <form
          className="mt-3 flex flex-wrap items-end gap-2 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            void act("config", { action: "config", open: config.open, maxUsers: Number(maxUsers) }, () => "Zapisano liczbę miejsc.");
          }}
        >
          <label>
            Liczba miejsc
            <input type="number" min={0} max={100} value={maxUsers} onChange={(e) => setMaxUsers(e.target.value)} className="mt-1 block w-28 rounded-xl border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950" />
          </label>
          <button className={btnSecondary} disabled={busy !== null || maxUsers === String(config.maxUsers)}>Zapisz</button>
        </form>
        <p className="mt-3 text-xs text-slate-500">
          Dzienne limity każdego konta poza Twoim: {limits.briefs} briefy, {Math.round(limits.audioSeconds / 60)} minut nagrań, {limits.questions} pytań do asystenta.
          {!data.canSendMail && " Uwaga: żadne Twoje konto Google nie ma uprawnienia wysyłania, więc linki trzeba będzie przekazać ręcznie."}
        </p>
      </section>

      <section className={card}>
        <h2 className="text-lg font-medium">Wnioski ({data.requests.length})</h2>
        {data.requests.length === 0 && <p className="mt-1 text-sm text-slate-500">Brak nowych wniosków.</p>}
        <ul className="mt-3 space-y-3">
          {data.requests.map((r) => (
            <li key={r.id} className="rounded-2xl border border-slate-200 p-3 text-sm dark:border-slate-800">
              <p className="font-medium">
                {r.firstName} {r.lastName}
              </p>
              <p className="text-slate-600 dark:text-slate-400">{r.email}</p>
              {(r.phone || r.company) && <p className="text-slate-600 dark:text-slate-400">{[r.phone, r.company].filter(Boolean).join(" · ")}</p>}
              {r.purpose && <p className="mt-1 italic text-slate-600 dark:text-slate-400">„{r.purpose}”</p>}
              <p className="mt-1 text-xs text-slate-500">Złożony {day(r.createdAt)}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button className={btnPrimary} disabled={busy !== null} onClick={() => void act(r.id, { action: "accept", id: r.id }, (x) => `Zaakceptowano. ${MAIL[x.mail ?? "failed"]}`)}>
                  Akceptuj
                </button>
                <button
                  className={btnSecondary}
                  disabled={busy !== null}
                  onClick={() => void act(r.id, { action: "reject", id: r.id, notify: notifyReject }, (x) => `Odrzucono, dane z wniosku usunięte. ${x.mail ? MAIL[x.mail].replace(" Przekaż link poniżej inną drogą.", "") : ""}`)}
                >
                  Odrzuć
                </button>
              </div>
            </li>
          ))}
        </ul>
        {data.requests.length > 0 && (
          <label className="mt-3 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
            <input type="checkbox" checked={notifyReject} onChange={(e) => setNotifyReject(e.target.checked)} />
            Przy odrzuceniu wyślij krótką, uprzejmą wiadomość
          </label>
        )}
      </section>

      <section className={card}>
        <h2 className="text-lg font-medium">Konta ({data.users.length})</h2>
        {data.users.length === 0 && <p className="mt-1 text-sm text-slate-500">Nikt poza Tobą nie ma jeszcze konta.</p>}
        <ul className="mt-3 space-y-3">
          {data.users.map((u) => (
            <li key={u.id} className="rounded-2xl border border-slate-200 p-3 text-sm dark:border-slate-800">
              <p className="font-medium">{u.name ?? u.email}</p>
              {u.name && <p className="text-slate-600 dark:text-slate-400">{u.email}</p>}
              {(u.phone || u.company) && <p className="text-slate-600 dark:text-slate-400">{[u.phone, u.company].filter(Boolean).join(" · ")}</p>}
              <p className={`mt-1 text-xs ${u.status === "blocked" ? "text-rose-700 dark:text-rose-400" : "text-slate-500"}`}>
                {STATUS[u.status]}
                {u.linkExpired && " (link wygasł)"} · założone {day(u.createdAt)} · ostatnio {day(u.lastActiveAt)}
              </p>
              <p className="text-xs text-slate-500">
                Dziś: briefy {u.usage.briefs}/{limits.briefs}, audio {Math.round(u.usage.audioSeconds / 60)}/{Math.round(limits.audioSeconds / 60)} min, pytania {u.usage.questions}/{limits.questions}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {u.status === "blocked" ? (
                  <button className={btnSecondary} disabled={busy !== null} onClick={() => void act(u.id, { action: "unblock", uid: u.id }, () => "Odblokowano.")}>
                    Odblokuj
                  </button>
                ) : (
                  <button className={btnSecondary} disabled={busy !== null} onClick={() => void act(u.id, { action: "block", uid: u.id }, () => "Zablokowano. Ta osoba została wylogowana.")}>
                    Zablokuj
                  </button>
                )}
                {u.status === "invited" && (
                  <button className={btnSecondary} disabled={busy !== null} onClick={() => void act(u.id, { action: "resend", uid: u.id }, (x) => `Nowy link (poprzedni przestał działać). ${MAIL[x.mail ?? "failed"]}`)}>
                    Wyślij link ponownie
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
