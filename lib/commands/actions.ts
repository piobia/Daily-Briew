import { accessTokenFor, NeedsReconnectError } from "../accounts/access";
import type { Deps as DataDeps } from "../data/preview";
import { deleteEvent, getEvent, insertEvent, patchEvent } from "../google/calendar";
import { buildReplyMime, createReplyDraft, trashThread } from "../google/gmail";
import { GoogleApiError } from "../google/http";
import { cutRecurrence } from "./recurrence";
import { sendMeetingMail } from "../meeting/send-mail";
import type { PendingActionRecord, Stores } from "../store/types";

/** To, co widzi przeglądarka (bez argumentów i skrótu sesji). */
export type ActionView = {
  id: string;
  tool: PendingActionRecord["tool"];
  summary: string;
  warning: string | null;
  destructive: boolean;
  confirmationsNeeded: number;
  confirmationsGiven: number;
  status: PendingActionRecord["status"] | "expired";
  result: string | null;
  expireAt: string;
};

export function actionView(r: PendingActionRecord, now: Date): ActionView {
  return {
    id: r.id,
    tool: r.tool,
    summary: r.summary,
    warning: r.warning,
    destructive: r.destructive,
    confirmationsNeeded: r.confirmationsNeeded,
    confirmationsGiven: r.confirmationsGiven,
    status: r.status === "pending" && r.expireAt <= now ? "expired" : r.status,
    result: r.result,
    expireAt: r.expireAt.toISOString(),
  };
}

/** Akcja z cudzej sesji wygląda jak nieistniejąca. */
export async function getActionFor(stores: Stores, id: string, sessionHash: string): Promise<PendingActionRecord | null> {
  const r = await stores.actions.get(id);
  return r && r.sessionHash === sessionHash ? r : null;
}

export type Executor = (rec: PendingActionRecord) => Promise<string>;

/** Wykonanie w Google. Wywoływane wyłącznie z confirmAction, po przejściu statusu na „executing”. */
export function googleExecutor(stores: Stores, data: DataDeps): Executor {
  return async (rec) => {
    const account = await stores.accounts.get(rec.accountId);
    if (!account) throw new ExecError("Konto nie jest już podłączone.");
    let token: string;
    try {
      token = await accessTokenFor(data, account);
    } catch (e) {
      if (e instanceof NeedsReconnectError) throw new ExecError(`Konto „${account.label}” trzeba podłączyć ponownie.`);
      throw e;
    }
    const a = rec.args as Record<string, string | null | undefined>;
    switch (rec.tool) {
      case "create_event":
        await insertEvent(data.fetcher, token, a.calendarId!, { title: a.title!, start: new Date(a.start!), end: new Date(a.end!), location: a.location ?? null, recurrence: a.recurrence ?? null });
        return a.recurrence ? "Dodano wydarzenie cykliczne do kalendarza." : "Dodano do kalendarza.";
      case "update_event":
        await patchEvent(data.fetcher, token, a.calendarId!, a.eventId!, {
          title: a.title ?? undefined,
          start: a.start ? new Date(a.start) : undefined,
          end: a.end ? new Date(a.end) : undefined,
        });
        return "Zmieniono wydarzenie.";
      case "delete_event": {
        // Starsze propozycje (bez scope) i wydarzenia pojedyncze: usuwamy dokładnie to wydarzenie.
        if (!a.scope || a.scope === "one") {
          await deleteEvent(data.fetcher, token, a.calendarId!, a.eventId!);
          return a.scope === "one" ? "Usunięto to wystąpienie. Reszta serii została." : "Usunięto wydarzenie.";
        }
        if (a.scope === "all") {
          await deleteEvent(data.fetcher, token, a.calendarId!, a.seriesId!);
          return "Usunięto całą serię.";
        }
        // „To i następne”: seria kończy się przed tym wystąpieniem (jak w Kalendarzu Google).
        const master = await getEvent(data.fetcher, token, a.calendarId!, a.seriesId!);
        if (!master?.recurrence) throw new ExecError("Tej serii już nie ma w kalendarzu.");
        const from = new Date(a.from!);
        if (master.start.getTime() >= from.getTime()) {
          await deleteEvent(data.fetcher, token, a.calendarId!, a.seriesId!);
          return "To było pierwsze wystąpienie, więc usunięto całą serię.";
        }
        await patchEvent(data.fetcher, token, a.calendarId!, a.seriesId!, { recurrence: cutRecurrence(master.recurrence, from, a.allDay === "1") });
        return "Usunięto to i następne wystąpienia. Wcześniejsze zostały.";
      }
      case "create_reply_draft": {
        const mime = buildReplyMime({ to: a.to!, subject: a.subject!, inReplyTo: a.inReplyTo ?? null, references: a.references ?? null, body: a.body! });
        await createReplyDraft(data.fetcher, token, a.threadId!, mime);
        return "Wersja robocza jest w Gmailu. Nic nie zostało wysłane.";
      }
      case "trash_email":
        await trashThread(data.fetcher, token, a.threadId!);
        return "Przeniesione do kosza.";
      case "send_meeting_request": {
        const m = await stores.meetings.get(a.meetingId!);
        if (!m || m.status !== "draft") throw new ExecError("Tej prośby już nie ma.");
        await sendMeetingMail(data.fetcher, token, { to: m.inviteeEmail, subject: a.subject!, body: a.body! });
        await stores.meetings.update(m.id, { status: "sent", updatedAt: new Date() });
        return `Wysłano prośbę o termin do ${m.inviteeEmail}. Dam znać, gdy odpowie.`;
      }
      case "book_meeting": {
        const m = await stores.meetings.get(a.meetingId!);
        if (!m || m.status === "booked") throw new ExecError("Ten termin jest już umówiony albo prośby już nie ma.");
        await insertEvent(data.fetcher, token, a.calendarId!, { title: a.title!, start: new Date(a.start!), end: new Date(a.end!) });
        await stores.meetings.update(m.id, { status: "booked", booked: { start: a.start!, end: a.end! }, updatedAt: new Date() });
        try {
          await sendMeetingMail(data.fetcher, token, { to: m.inviteeEmail, subject: a.subject!, body: a.body! });
        } catch {
          return `Wpis jest w kalendarzu, ale potwierdzenia do ${m.inviteeEmail} nie udało się wysłać. Daj znać tej osobie sam.`;
        }
        return `Umówione. Wpis jest w kalendarzu, a ${m.inviteeEmail} dostał potwierdzenie.`;
      }
    }
  };
}

export class ExecError extends Error {}

export type ConfirmResult =
  | { ok: true; state: "needs-second"; question: string; action: ActionView }
  | { ok: true; state: "done" | "failed"; action: ActionView }
  | { ok: false; status: number; error: string };

/**
 * Potwierdzenie: ta sama sesja, status „pending”, przed terminem, a `step` musi
 * równać się liczbie danych już potwierdzeń. Zmiana statusu idzie w transakcji,
 * więc podwójne kliknięcie nie wykona akcji dwa razy ani nie przeskoczy
 * drugiego potwierdzenia usunięcia.
 */
export async function confirmAction(
  stores: Stores,
  exec: Executor,
  p: { id: string; sessionHash: string; step: number; now: Date },
): Promise<ConfirmResult> {
  const t = await stores.actions.transition(p.id, (r) => {
    if (r.sessionHash !== p.sessionHash) return { refuse: "not-found" };
    if (r.status !== "pending") return { refuse: "not-pending" };
    if (r.expireAt <= p.now) return { refuse: "expired" };
    if (r.confirmationsGiven !== p.step) return { refuse: "stale-step" };
    const given = r.confirmationsGiven + 1;
    return given >= r.confirmationsNeeded ? { confirmationsGiven: given, status: "executing" } : { confirmationsGiven: given };
  });
  if (!t.ok) {
    const status = t.reason === "not-found" ? 404 : t.reason === "expired" ? 410 : 409;
    return { ok: false, status, error: t.reason };
  }
  const rec = t.record;
  if (rec.status !== "executing") {
    return { ok: true, state: "needs-second", question: "Na pewno usunąć?", action: actionView(rec, p.now) };
  }
  let result: string;
  let status: "done" | "failed";
  try {
    result = await exec(rec);
    status = "done";
  } catch (e) {
    status = "failed";
    if (e instanceof ExecError) result = e.message;
    else if (e instanceof GoogleApiError && e.status === 403 && (rec.tool === "send_meeting_request" || rec.tool === "book_meeting"))
      result = "Brak uprawnienia do wysyłki maili: w Ustawienia → Konta dotknij „Podłącz ponownie” przy swoim koncie.";
    else if (e instanceof GoogleApiError) result = e.status === 404 || e.status === 410 ? (rec.tool === "trash_email" ? "Tego maila już nie ma." : "Tego już nie ma w kalendarzu.") : `Google odpowiedziało błędem ${e.status}.`;
    else result = "Nie udało się wykonać akcji.";
  }
  await stores.actions.update(rec.id, { status, result });
  return { ok: true, state: status, action: actionView({ ...rec, status, result }, p.now) };
}

export async function rejectAction(stores: Stores, p: { id: string; sessionHash: string; now: Date }) {
  const t = await stores.actions.transition(p.id, (r) => {
    if (r.sessionHash !== p.sessionHash) return { refuse: "not-found" };
    if (r.status !== "pending") return { refuse: "not-pending" };
    return { status: "rejected", result: "Odrzucono." };
  });
  if (!t.ok) return { ok: false as const, status: t.reason === "not-found" ? 404 : 409, error: t.reason };
  return { ok: true as const, action: actionView(t.record, p.now) };
}
