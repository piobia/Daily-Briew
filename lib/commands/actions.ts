import { NeedsReconnectError } from "../accounts/access";
import type { Deps as DataDeps } from "../data/preview";
import { openAccount } from "../providers";
import { ProviderApiError, type OpenedAccount } from "../providers/types";
import { cutRecurrence } from "./recurrence";
import { removeBookedEvent, rotateToken, withLink } from "../meeting/manage";
import { sendMeetingMail, type MailAttachment } from "../meeting/send-mail";
import { readAgendaFile } from "../meeting/agenda";
import type { AudioStorage } from "../audio/storage";
import type { PendingActionRecord, Stores } from "../store/types";
import { errorFields, log } from "../log";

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
  /** Karty, które ta propozycja zastąpiła. */
  replaces?: string[];
  /** Nowy wpis do kalendarza: pola do „Edytuj” przed potwierdzeniem. */
  draft?: EventDraft;
};

export type EventDraft = {
  title: string;
  start: string;
  end: string;
  calendarId: string;
  accountId: string;
  location: string | null;
  guests: string[];
  description: string | null;
  recurring: boolean;
};

function draftOf(r: PendingActionRecord): EventDraft | undefined {
  if (r.tool !== "create_event") return undefined;
  const a = r.args as Record<string, string | null | undefined>;
  return {
    title: a.title ?? "",
    start: a.start ?? "",
    end: a.end ?? "",
    calendarId: a.calendarId ?? "",
    accountId: r.accountId,
    location: a.location ?? null,
    guests: a.guests ? a.guests.split(",") : [],
    description: a.description ?? null,
    recurring: !!a.recurrence,
  };
}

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
    ...(r.replaces?.length ? { replaces: r.replaces } : {}),
    ...(r.status === "pending" && r.tool === "create_event" ? { draft: draftOf(r) } : {}),
  };
}

/** Akcja z cudzej sesji wygląda jak nieistniejąca. */
export async function getActionFor(stores: Stores, id: string, sessionHash: string): Promise<PendingActionRecord | null> {
  const r = await stores.actions.get(id);
  return r && r.sessionHash === sessionHash ? r : null;
}

export type Executor = (rec: PendingActionRecord) => Promise<string>;

/** Wpis z gośćmi w moim kalendarzu (dodanie albo umówione spotkanie): goście z aplikacji dostają zaproszenie. */
export type GuestEvent = {
  guests: string[];
  title: string;
  start: string;
  end: string;
  agenda: string | null;
  organizerEmail: string;
  event: { accountId: string; calendarId: string; eventId: string };
  status: "pending" | "confirmed";
};
export type ExecutorHooks = { guestEvent?: (e: GuestEvent) => Promise<unknown> };

async function runHook(hooks: ExecutorHooks, e: GuestEvent | null) {
  if (!e || !hooks.guestEvent) return;
  try {
    await hooks.guestEvent(e);
  } catch (err) {
    // Wpis już jest w kalendarzu: brak zaproszenia w aplikacji nie może cofnąć akcji.
    log("WARNING", "invite.hook.error", errorFields(err));
  }
}

/** Wykonanie w Google. Wywoływane wyłącznie z confirmAction, po przejściu statusu na „executing”. */
export function googleExecutor(stores: Stores, data: DataDeps, files: AudioStorage | null = null, hooks: ExecutorHooks = {}): Executor {
  return async (rec) => {
    const account = await stores.accounts.get(rec.accountId);
    if (!account) throw new ExecError("Konto nie jest już podłączone.");
    let opened: OpenedAccount;
    try {
      opened = await openAccount(data, account);
    } catch (e) {
      if (e instanceof NeedsReconnectError) throw new ExecError(`Konto „${account.label}” trzeba podłączyć ponownie.`);
      throw e;
    }
    const { mail, calendar } = opened;
    const ms = opened.provider === "microsoft";
    const a = rec.args as Record<string, string | null | undefined>;
    switch (rec.tool) {
      case "create_event": {
        const created = await calendar.insertEvent(a.calendarId!, { title: a.title!, start: new Date(a.start!), end: new Date(a.end!), location: a.location ?? null, description: a.description ?? null, recurrence: a.recurrence ?? null, guests: a.guests ? a.guests.split(",") : undefined });
        // Spotkania cykliczne zostają tylko w Google (zaproszenie w aplikacji dotyczy jednego terminu).
        if (a.guests && created?.id && !a.recurrence)
          await runHook(hooks, { guests: a.guests.split(","), title: a.title!, start: new Date(a.start!).toISOString(), end: new Date(a.end!).toISOString(), agenda: a.description ?? null, organizerEmail: account.email, event: { accountId: account.id, calendarId: a.calendarId!, eventId: created.id }, status: "pending" });
        return `${a.recurrence ? "Dodano wydarzenie cykliczne do kalendarza." : "Dodano do kalendarza."}${a.guests ? " Goście dostali zaproszenie." : ""}`;
      }
      case "update_event": {
        if (a.title || a.start || a.end)
          await calendar.patchEvent(a.calendarId!, a.eventId!, {
            title: a.title ?? undefined,
            start: a.start ? new Date(a.start) : undefined,
            end: a.end ? new Date(a.end) : undefined,
          });
        const added = a.addGuests ? await calendar.addGuests(a.calendarId!, a.eventId!, a.addGuests.split(",")) : 0;
        if (a.addGuests && !a.title && !a.start && !a.end) return added ? "Dodano gości. Dostali zaproszenie." : "Ci goście już byli zaproszeni.";
        return added ? "Zmieniono wydarzenie i zaproszono gości." : "Zmieniono wydarzenie.";
      }
      case "delete_event": {
        // Starsze propozycje (bez scope) i wydarzenia pojedyncze: usuwamy dokładnie to wydarzenie.
        if (!a.scope || a.scope === "one") {
          // Spotkanie umówione w zakładce „Spotkanie”: gość dostaje od Google odwołanie i wpis znika z jego kalendarza.
          const booked = (await stores.meetings.list()).find((x) => x.status === "booked" && x.bookedEvent?.eventId === a.eventId && x.bookedEvent?.guest);
          await calendar.deleteEvent(a.calendarId!, a.eventId!, !!booked);
          if (booked) {
            await stores.meetings.update(booked.id, { status: "cancelled", updatedAt: new Date() });
            return `Usunięto spotkanie. ${booked.inviteeEmail} dostał od ${ms ? "Outlooka" : "Google"} odwołanie.`;
          }
          return a.scope === "one" ? "Usunięto to wystąpienie. Reszta serii została." : "Usunięto wydarzenie.";
        }
        if (a.scope === "all") {
          await calendar.deleteEvent(a.calendarId!, a.seriesId!);
          return "Usunięto całą serię.";
        }
        // „To i następne”: seria kończy się przed tym wystąpieniem (jak w Kalendarzu Google).
        const master = await calendar.getEvent(a.calendarId!, a.seriesId!);
        if (!master?.recurrence) throw new ExecError("Tej serii już nie ma w kalendarzu.");
        const from = new Date(a.from!);
        if (master.start.getTime() >= from.getTime()) {
          await calendar.deleteEvent(a.calendarId!, a.seriesId!);
          return "To było pierwsze wystąpienie, więc usunięto całą serię.";
        }
        await calendar.patchEvent(a.calendarId!, a.seriesId!, { recurrence: cutRecurrence(master.recurrence, from, a.allDay === "1") });
        return "Usunięto to i następne wystąpienia. Wcześniejsze zostały.";
      }
      case "create_reply_draft": {
        // Moja stopka z ustawień na końcu szkicu (Gmail nie dodaje jej do szkiców z API).
        const sig = (await stores.settings.get()).mailSignature?.trim();
        const body = sig && !a.body!.includes(sig) ? `${a.body!.trimEnd()}\n\n${sig}` : a.body!;
        await mail.createReplyDraft(a.threadId!, { to: a.to!, subject: a.subject!, inReplyTo: a.inReplyTo ?? null, references: a.references ?? null, body });
        return `Wersja robocza jest w ${ms ? "Outlooku" : "Gmailu"}. Nic nie zostało wysłane.`;
      }
      case "trash_email":
        await mail.trashThread(a.threadId!);
        return "Przeniesione do kosza.";
      case "send_meeting_request": {
        const m = await stores.meetings.get(a.meetingId!);
        if (!m || m.status !== "draft") throw new ExecError("Tej prośby już nie ma.");
        let file: MailAttachment | null = null;
        if (m.attachment) {
          const bytes = files ? await readAgendaFile(files, m.attachment) : null;
          if (!bytes) throw new ExecError("Pliku agendy już nie ma. Przygotuj prośbę jeszcze raz i dołącz plik.");
          file = { name: m.attachment.name, type: m.attachment.type, data: bytes };
        }
        await sendMeetingMail(opened, { to: m.inviteeEmail, subject: a.subject!, body: a.body! }, file);
        await stores.meetings.update(m.id, { status: "sent", updatedAt: new Date() });
        return `Wysłano prośbę o termin do ${m.inviteeEmail}. Dam znać, gdy odpowie.`;
      }
      case "book_meeting": {
        const m = await stores.meetings.get(a.meetingId!);
        if (!m || m.status === "booked") throw new ExecError("Ten termin jest już umówiony albo prośby już nie ma.");
        // Druga osoba dostaje zaproszenie Google (gość); wpis w moim kalendarzu jak dotąd.
        const ev = await calendar.insertMeetingWithGuest(a.calendarId!, { title: a.title!, start: new Date(a.start!), end: new Date(a.end!), description: a.description ?? null, guestEmail: m.inviteeEmail });
        await stores.meetings.update(m.id, {
          status: "booked",
          booked: { start: a.start!, end: a.end! },
          bookedEvent: { calendarId: a.calendarId!, eventId: ev?.id ?? null, title: a.title!, guest: true },
          change: null,
          updatedAt: new Date(),
        });
        // Druga osoba wybrała ten termin sama, więc u niej (jeśli ma aplikację) od razu „Potwierdzone”.
        if (ev?.id)
          await runHook(hooks, { guests: [m.inviteeEmail], title: m.title, start: a.start!, end: a.end!, agenda: m.agenda ?? null, organizerEmail: account.email, event: { accountId: account.id, calendarId: a.calendarId!, eventId: ev.id }, status: "confirmed" });
        // Przełożenie: stary wpis znika dopiero teraz, gdy nowy termin jest w kalendarzu.
        let moved = "";
        const old = m.rescheduleOf ? await stores.meetings.get(m.rescheduleOf) : null;
        if (old && old.status === "booked") {
          try {
            await removeBookedEvent(calendar, old, a.calendarId!);
            await stores.meetings.update(old.id, { status: "cancelled", updatedAt: new Date() });
            moved = " Stary termin usunięto z kalendarza.";
          } catch {
            moved = " Starego wpisu nie udało się usunąć: usuń go w kalendarzu.";
          }
        }
        try {
          await sendMeetingMail(opened, { to: m.inviteeEmail, subject: a.subject!, body: a.body! });
        } catch {
          return `Wpis jest w kalendarzu, ale potwierdzenia do ${m.inviteeEmail} nie udało się wysłać. Daj znać tej osobie sam.${moved}`;
        }
        return `Umówione. Wpis jest w kalendarzu, a ${m.inviteeEmail} dostał potwierdzenie.${moved}`;
      }
      case "cancel_request": {
        const m = await stores.meetings.get(a.meetingId!);
        if (!m || m.status === "cancelled") throw new ExecError("Tej prośby już nie ma.");
        if (m.status === "booked") throw new ExecError("Ten termin jest już umówiony: odwołaj spotkanie.");
        await stores.meetings.update(m.id, { status: "cancelled", updatedAt: new Date() });
        if (a.notify !== "1") return "Odwołano prośbę. Link już nie działa. Nikt nie dostał maila.";
        try {
          await sendMeetingMail(opened, { to: m.inviteeEmail, subject: a.subject!, body: a.body! });
        } catch (e) {
          if (e instanceof ProviderApiError && e.status === 403) throw e;
          return `Prośba odwołana (link nie działa), ale maila do ${m.inviteeEmail} nie udało się wysłać.`;
        }
        return `Odwołano prośbę. Link już nie działa, a ${m.inviteeEmail} dostał informację, że termin jest nieaktualny.`;
      }
      case "cancel_meeting": {
        const m = await stores.meetings.get(a.meetingId!);
        if (!m || m.status !== "booked") throw new ExecError("Tego spotkania już nie ma albo nie jest umówione.");
        const cal = account.calendars.find((c) => c.primary) ?? account.calendars[0];
        const removed = await removeBookedEvent(calendar, m, m.bookedEvent?.calendarId ?? cal?.id ?? "primary");
        await stores.meetings.update(m.id, { status: "cancelled", updatedAt: new Date() });
        const what = removed ? "Wpis usunięto z kalendarza." : "Wpisu w kalendarzu już nie było.";
        if (a.notify !== "1") return `Odwołano spotkanie. ${what} Nikt nie dostał maila.`;
        try {
          await sendMeetingMail(opened, { to: m.inviteeEmail, subject: a.subject!, body: a.body! });
        } catch {
          return `Odwołano spotkanie. ${what} Maila do ${m.inviteeEmail} nie udało się wysłać: daj znać tej osobie sam.`;
        }
        return `Odwołano spotkanie. ${what} ${m.inviteeEmail} dostał przeprosiny.`;
      }
      case "remind_meeting": {
        const m = await stores.meetings.get(a.meetingId!);
        const now = new Date();
        if (!m || m.status !== "sent" || m.expireAt <= now) throw new ExecError(m?.status === "answered" ? "Ta osoba już odpowiedziała." : "Tej prośby już nie ma.");
        // Nowy link (w bazie jest tylko skrót starego). Stary rekord znika dopiero po udanej wysyłce.
        const { token: link, rec } = await rotateToken(stores, m, now);
        try {
          await sendMeetingMail(opened, { to: m.inviteeEmail, subject: a.subject!, body: withLink(a.body!, `${a.origin}/spotkanie/${link}`) });
        } catch (e) {
          await stores.meetings.delete(rec.id);
          throw e;
        }
        await stores.meetings.delete(m.id);
        return `Wysłano przypomnienie do ${m.inviteeEmail}.`;
      }
    }
  };
}

export class ExecError extends Error {}

const MAIL_TOOLS = new Set<PendingActionRecord["tool"]>(["send_meeting_request", "book_meeting", "cancel_request", "cancel_meeting", "remind_meeting"]);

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
    return { ok: true, state: "needs-second", question: rec.tool === "cancel_meeting" ? "Na pewno odwołać?" : "Na pewno usunąć?", action: actionView(rec, p.now) };
  }
  let result: string;
  let status: "done" | "failed";
  try {
    result = await exec(rec);
    status = "done";
  } catch (e) {
    status = "failed";
    if (e instanceof ExecError) result = e.message;
    else if (e instanceof ProviderApiError && e.status === 403 && MAIL_TOOLS.has(rec.tool))
      result = `Brak uprawnienia ${e.provider === "microsoft" ? "Microsoft" : "Google"} do tej akcji: w Ustawienia → Konta włącz je przy swoim koncie („Włącz”) albo dotknij „Podłącz ponownie”.`;
    else if (e instanceof ProviderApiError && e.api === "outlook-meeting-mail" && e.status === 413) result = "Outlook przyjmuje przez aplikację załącznik do 3 MB. Zmniejsz plik albo wyślij z konta Google.";
    else if (e instanceof ProviderApiError && e.api === "calendar-recurrence") result = "Outlook nie obsługuje takiej reguły powtarzania.";
    else if (e instanceof ProviderApiError)
      result =
        e.status === 404 || e.status === 410
          ? rec.tool === "trash_email"
            ? "Tego maila już nie ma."
            : "Tego już nie ma w kalendarzu."
          : `${e.provider === "microsoft" ? "Microsoft" : "Google"} odpowiedziało błędem ${e.status}.`;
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
