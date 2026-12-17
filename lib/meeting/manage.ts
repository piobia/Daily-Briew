import { randomBytes, randomUUID } from "node:crypto";
import { plRange } from "../commands/format";
import { ACTION_TTL_MS, type ToolContext } from "../commands/tools";
import { deleteEvent, listEvents, patchEvent } from "../google/calendar";
import { accessTokenFor, NeedsReconnectError } from "../accounts/access";
import type { Deps as DataDeps } from "../data/preview";
import { GoogleApiError, type Fetcher } from "../google/http";
import { log } from "../log";
import { sendToAll, type PushSender } from "../push";
import type { AccountRecord, MeetingRecord, PendingActionRecord, Stores } from "../store/types";
import { createMeetingRequest, signOff, tokenHash } from "./request";

/*
 * Zarządzanie prośbami i umówionymi spotkaniami: odwołanie (z mailem albo bez),
 * przypomnienie, przełożenie i grupy na liście. Każdy mail wychodzi dopiero po
 * potwierdzeniu na ekranie (pending action), a wysyła go wyłącznie wykonawca akcji.
 */

const DAY = 86400_000;
/** Bez odpowiedzi przez tyle czasu: powiadomienie z przyciskiem „Przypomnij”. */
export const REMIND_AFTER_MS = 2 * DAY;
export const MAX_MAIL_BODY = 3000;
/** W treści przypomnienia to miejsce zastępuje nowy link (stary przestaje działać). */
export const LINK_PLACEHOLDER = "[link]";

export type MeetingGroup = "czeka" | "wybierz" | "umowione" | "minione";

/** Czeka (wysłane), Do wybrania (odpowiedź jest), Umówione (przyszłe), Minione (reszta). */
export function meetingGroup(m: Pick<MeetingRecord, "status" | "booked" | "expireAt">, now: Date): MeetingGroup {
  if (m.status === "booked") return m.booked && new Date(m.booked.end) > now ? "umowione" : "minione";
  if (m.status === "cancelled" || m.status === "draft" || m.expireAt <= now) return "minione";
  return m.status === "answered" ? "wybierz" : "czeka";
}

export type MailKind = "odwolanie" | "nieaktualne" | "przypomnienie";



/** Domyślne treści (użytkownik może je zmienić przed wysłaniem). */
export function mailDraft(kind: MailKind, m: Pick<MeetingRecord, "title" | "minutes" | "booked">, from: string, signature?: string | null): { subject: string; body: string } {
  const sign = (f: string) => signOff(f, signature);
  if (kind === "odwolanie") {
    const when = m.booked ? ` (${plRange(new Date(m.booked.start), new Date(m.booked.end))})` : "";
    return {
      subject: `Odwołane spotkanie: ${m.title}`,
      body: ["Dzień dobry,", "", `niestety muszę odwołać nasze spotkanie „${m.title}”${when}. Przepraszam za kłopot.`, ...sign(from)].join("\n"),
    };
  }
  if (kind === "nieaktualne") {
    return {
      subject: `Termin już nieaktualny: ${m.title}`,
      body: ["Dzień dobry,", "", `moja prośba o termin spotkania „${m.title}” jest już nieaktualna, więc nie trzeba nic wybierać. Link przestał działać. Przepraszam za kłopot.`, ...sign(from)].join("\n"),
    };
  }
  return {
    subject: `Przypomnienie: termin spotkania „${m.title}”`,
    body: [
      "Dzień dobry,",
      "",
      `uprzejmie przypominam o prośbie o wybór terminu spotkania „${m.title}” (${m.minutes} min). Wystarczy zaznaczyć pasujące godziny tutaj:`,
      LINK_PLACEHOLDER,
      "",
      "Jeśli żaden termin nie pasuje, wystarczy odpisać.",
      ...sign(from),
    ].join("\n"),
  };
}

/** Treść od użytkownika: bez znaków sterujących, z limitem. Pusta oznacza szablon. */
export function cleanBody(body: string | null | undefined): string | null {
  const v = (body ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
    .trim()
    .slice(0, MAX_MAIL_BODY);
  return v || null;
}

/** Link w przypomnieniu: tam, gdzie był znacznik, albo na końcu. */
export function withLink(body: string, link: string): string {
  return body.includes(LINK_PLACEHOLDER) ? body.split(LINK_PLACEHOLDER).join(link) : `${body}\n\n${link}`;
}

type Base = { sessionHash: string; conversationId: string; now: Date };

function action(p: Base, a: Omit<PendingActionRecord, "id" | "status" | "confirmationsGiven" | "sessionHash" | "conversationId" | "result" | "createdAt" | "expireAt">): PendingActionRecord {
  return {
    ...a,
    id: randomUUID(),
    confirmationsGiven: 0,
    status: "pending",
    sessionHash: p.sessionHash,
    conversationId: p.conversationId,
    result: null,
    createdAt: p.now,
    expireAt: new Date(p.now.getTime() + ACTION_TTL_MS),
  };
}

async function load(stores: Stores, id: string): Promise<{ error: string } | { m: MeetingRecord; account: AccountRecord }> {
  const m = await stores.meetings.get(id);
  if (!m) return { error: "Tego spotkania już nie ma na liście." };
  const account = await stores.accounts.get(m.accountId);
  if (!account) return { error: "Konto tego spotkania nie jest już podłączone." };
  return { m, account };
}

/**
 * Odwołanie. Umówione: usunięcie wpisu z kalendarza (dwa potwierdzenia) i opcjonalnie mail
 * z przeprosinami. Prośba: link przestaje działać, opcjonalnie mail „termin już nieaktualny”.
 */
export async function proposeCancel(stores: Stores, p: Base & { meetingId: string; notify: boolean; body?: string | null }): Promise<{ actionId: string } | { error: string }> {
  const l = await load(stores, p.meetingId);
  if ("error" in l) return { error: l.error };
  const { m, account } = l;
  if (m.status === "cancelled") return { error: "To spotkanie jest już odwołane." };
  const booked = m.status === "booked";
  if (booked && m.booked && new Date(m.booked.end) <= p.now) return { error: "To spotkanie już się odbyło. Możesz je tylko usunąć z listy." };
  const draft = mailDraft(booked ? "odwolanie" : "nieaktualne", m, account.email, (await stores.settings.get()).mailSignature);
  const body = cleanBody(p.body) ?? draft.body;
  const args = { meetingId: m.id, notify: p.notify ? "1" : "0", to: m.inviteeEmail, subject: draft.subject, body };
  const mail = p.notify ? ` i wysłać do ${m.inviteeEmail} mail „${draft.subject}”` : ` bez maila do ${m.inviteeEmail}`;
  const rec = booked
    ? action(p, {
        tool: "cancel_meeting",
        accountId: account.id,
        args,
        summary: `Odwołać spotkanie „${m.title}” (${m.booked ? plRange(new Date(m.booked.start), new Date(m.booked.end)) : "bez terminu"}): usunąć wpis z kalendarza${m.bookedEvent?.guest ? ` (Google od razu wyśle odwołanie do ${m.inviteeEmail})` : ""}${mail}`,
        warning: p.notify ? "Mail wyjdzie z Twojej skrzynki." : null,
        destructive: true,
        confirmationsNeeded: 2,
      })
    : action(p, {
        tool: "cancel_request",
        accountId: account.id,
        args,
        summary: `Odwołać prośbę o termin „${m.title}”: link przestanie działać${mail}`,
        warning: p.notify ? "Mail wyjdzie z Twojej skrzynki." : null,
        destructive: false,
        confirmationsNeeded: 1,
      });
  await stores.actions.create(rec);
  return { actionId: rec.id };
}

/** Uprzejme przypomnienie do osoby, która jeszcze nie odpowiedziała. Link zostanie wymieniony na nowy. */
export async function proposeRemind(stores: Stores, p: Base & { meetingId: string; body?: string | null; appOrigin: string }): Promise<{ actionId: string } | { error: string }> {
  const l = await load(stores, p.meetingId);
  if ("error" in l) return { error: l.error };
  const { m, account } = l;
  if (m.status !== "sent" || m.expireAt <= p.now) return { error: m.status === "answered" ? "Ta osoba już odpowiedziała: wybierz termin." : "Tej prośby nie da się już przypomnieć." };
  const draft = mailDraft("przypomnienie", m, account.email, (await stores.settings.get()).mailSignature);
  const rec = action(p, {
    tool: "remind_meeting",
    accountId: account.id,
    args: { meetingId: m.id, to: m.inviteeEmail, subject: draft.subject, body: cleanBody(p.body) ?? draft.body, origin: p.appOrigin },
    summary: `Wysłać do ${m.inviteeEmail} przypomnienie o wyborze terminu „${m.title}”, z konta ${account.email}`,
    warning: "Mail wyjdzie z Twojej skrzynki. Dostanie nowy link (stary przestanie działać).",
    destructive: false,
    confirmationsNeeded: 1,
  });
  await stores.actions.create(rec);
  return { actionId: rec.id };
}

/** Szuka spotkań po imieniu albo adresie („z Anną”, „jan@firma.pl”), bez minionych. */
export function findMeetings(list: MeetingRecord[], who: string, now: Date): MeetingRecord[] {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/ł/g, "l");
  const q = norm(who.trim());
  if (!q) return [];
  // Odmiana imion: „Anną” → „ann”, „Janem” → „jan”. Wystarczy wspólny początek (min. 3 litery).
  const stem = q.length > 4 ? q.slice(0, Math.max(3, q.length - 2)) : q;
  return list.filter((m) => {
    if (meetingGroup(m, now) === "minione") return false;
    const email = norm(m.inviteeEmail);
    const local = email.split("@")[0];
    const words = local.split(/[._\-+0-9]+/).filter(Boolean);
    return email === q || local.includes(q) || words.some((w) => w.startsWith(stem)) || norm(m.title).includes(q);
  });
}

/** Wpis spotkania w kalendarzu: po zapisanym id, a w starszych rekordach po czasie i tytule. */
export async function removeBookedEvent(fetcher: Fetcher, token: string, m: MeetingRecord, fallbackCalendarId: string): Promise<boolean> {
  if (!m.booked) return false;
  const ev = m.bookedEvent;
  const calendarId = ev?.calendarId ?? fallbackCalendarId;
  let eventId = ev?.eventId ?? null;
  if (!eventId) {
    const start = new Date(m.booked.start);
    const end = new Date(m.booked.end);
    const title = ev?.title ?? `${m.title} (${m.inviteeEmail})`;
    const items = await listEvents(fetcher, token, calendarId, new Date(start.getTime() - 60_000), new Date(end.getTime() + 60_000));
    eventId = items.find((e) => e.title === title && e.start.getTime() === start.getTime())?.id ?? null;
  }
  if (!eventId) return false;
  try {
    await deleteEvent(fetcher, token, calendarId, eventId, !!ev?.guest);
    return true;
  } catch (e) {
    if (e instanceof GoogleApiError && (e.status === 404 || e.status === 410)) return false;
    throw e;
  }
}

/** Nowy link do tej samej prośby (w bazie jest tylko skrót tokenu, więc starego nie da się odtworzyć). */
export async function rotateToken(stores: Stores, m: MeetingRecord, now: Date): Promise<{ token: string; rec: MeetingRecord }> {
  const token = randomBytes(24).toString("base64url");
  const rec: MeetingRecord = { ...m, id: tokenHash(token), remindedAt: now };
  await stores.meetings.put(rec);
  return { token, rec };
}

/**
 * Z harmonogramu: prośba bez odpowiedzi od 2 dni dostaje jedno powiadomienie z przyciskiem
 * „Przypomnij”. Bez adresu i tematu w treści powiadomienia; mail wychodzi dopiero po potwierdzeniu.
 */
export async function runMeetingReminders(deps: { stores: Stores; push: PushSender | null; now: Date }): Promise<number> {
  if (!deps.push) return 0;
  const due = (await deps.stores.meetings.list()).filter(
    (m) => m.status === "sent" && !m.remindedAt && m.expireAt > deps.now && deps.now.getTime() - m.updatedAt.getTime() >= REMIND_AFTER_MS,
  );
  let sent = 0;
  for (const m of due) {
    if (!(await deps.stores.notices.claim(`meetrem_${m.id.slice(0, 40)}`, m.expireAt))) continue;
    await sendToAll(deps.stores.push, deps.push, {
      title: "Brak odpowiedzi na prośbę o termin",
      body: "Od 2 dni nikt nie wybrał terminu. Wysłać uprzejme przypomnienie?",
      url: `/?widok=spotkanie&przypomnij=${m.id}`,
      tag: `meetrem-${m.id.slice(0, 16)}`,
      actions: false,
      buttons: [{ action: "remind", title: "Przypomnij" }],
    });
    sent++;
  }
  if (sent) log("INFO", "meeting.remind-push", { count: sent });
  return sent;
}

const ymd = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

/**
 * „Przełóż”: ta sama osoba dostaje (po potwierdzeniu) nowe wolne terminy. Stary wpis
 * w kalendarzu zostaje do chwili, gdy wybierzesz nowy termin.
 */
export async function proposeReschedule(
  deps: { stores: Stores; data: DataDeps },
  p: Base & { meetingId: string; appOrigin: string; days?: number; dayStart?: string; dayEnd?: string; ctx?: ToolContext },
): Promise<{ actionId: string; meetingId: string } | { error: string }> {
  const m = await deps.stores.meetings.get(p.meetingId);
  if (!m || meetingGroup(m, p.now) !== "umowione") return { error: "Przełożyć można tylko umówione, przyszłe spotkanie." };
  const pending = (await deps.stores.meetings.list()).find((x) => x.rescheduleOf === m.id && (x.status === "sent" || x.status === "answered") && x.expireAt > p.now);
  if (pending) return { error: "Prośba o nowy termin już poszła. Poczekaj na odpowiedź albo ją odwołaj." };
  const days = Math.min(366, Math.max(1, p.days ?? 7));
  return createMeetingRequest(deps, {
    email: m.inviteeEmail,
    title: m.title,
    minutes: m.minutes,
    from: ymd(p.now),
    to: ymd(new Date(p.now.getTime() + (days - 1) * DAY)),
    dayStart: p.dayStart ?? "09:00",
    dayEnd: p.dayEnd ?? "17:00",
    rescheduleOf: m.id,
    agenda: m.agenda ?? null,
    attachment: m.attachment ?? null,
    sessionHash: p.sessionHash,
    conversationId: p.conversationId,
    now: p.now,
    appOrigin: p.appOrigin,
    ctx: p.ctx,
  });
}

/**
 * Decyzja organizatora o prośbie osoby z linku: „approve” przesuwa wpis w kalendarzu
 * (Google wysyła gościowi aktualizację), „keep” zostawia obecny termin.
 */
export async function decideMeetingChange(stores: Stores, data: DataDeps, p: { id: string; op: "approve" | "keep"; now: Date }): Promise<{ note: string } | { error: string }> {
  const m = await stores.meetings.get(p.id);
  if (!m || m.status !== "booked" || !m.change) return { error: "Nie ma prośby o zmianę." };
  if (p.op === "keep") {
    await stores.meetings.update(m.id, { change: null, updatedAt: p.now });
    return { note: `Termin bez zmian. ${m.inviteeEmail} nie dostał automatycznej wiadomości: jeśli chcesz, napisz do tej osoby.` };
  }
  if (new Date(m.change.start) <= p.now) return { error: "Proponowany termin już minął." };
  const ev = m.bookedEvent;
  if (!ev?.eventId) return { error: "Nie znam wpisu tego spotkania w kalendarzu. Zmień termin w kalendarzu sam." };
  const account = await stores.accounts.get(m.accountId);
  if (!account) return { error: "Konto tego spotkania nie jest już podłączone." };
  let token: string;
  try {
    token = await accessTokenFor(data, account);
  } catch (e) {
    if (e instanceof NeedsReconnectError) return { error: `Konto „${account.label}” trzeba podłączyć ponownie.` };
    throw e;
  }
  try {
    await patchEvent(data.fetcher, token, ev.calendarId, ev.eventId, { start: new Date(m.change.start), end: new Date(m.change.end) }, true);
  } catch (e) {
    if (e instanceof GoogleApiError && (e.status === 404 || e.status === 410)) return { error: "Tego wpisu nie ma już w Twoim kalendarzu." };
    throw e;
  }
  await stores.meetings.update(m.id, { booked: { start: m.change.start, end: m.change.end }, change: null, updatedAt: p.now });
  return { note: `Przeniesiono. ${m.inviteeEmail} dostał od Google aktualizację zaproszenia.` };
}
