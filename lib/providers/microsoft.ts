import { graphToRrule, rruleToGraph, type GraphRecurrence } from "../microsoft/recurrence";
import { graphGet, graphList, graphWrite, MicrosoftApiError, MS_TZ, warsawLocal } from "../microsoft/http";
import type { Fetcher } from "../google/http";
import { zonedDate, zonedTime } from "../time";
import type {
  CalEvent,
  CalendarInfo,
  CalendarProvider,
  EditableEvent,
  EventDetails,
  EventPatch,
  Invitation,
  MailMeta,
  MailProvider,
  MailQuery,
  NewEvent,
  ReplyDraft,
  Sender,
  ThreadMessage,
} from "./types";

/**
 * Wtyczka Microsoft (etap 4): poczta Outlook i Kalendarz Outlook przez Microsoft Graph,
 * za tymi samymi kontraktami co Google. Różnice wobec Gmaila:
 * - wątek = conversationId, fragment = bodyPreview;
 * - etykiet i kategorii (Promocje…) Outlook nie ma: filtry etykiet są puste, kategorie nie są pomijane;
 * - „ważne” = wiadomość oznaczona przez nadawcę jako ważna (importance = high);
 * - kosz = folder „Elementy usunięte” (można przywrócić), nigdy trwałe usunięcie.
 */

// ── Poczta ──────────────────────────────────────────────────────────────────

type Addr = { emailAddress?: { name?: string; address?: string } };
type RawMessage = {
  id: string;
  conversationId?: string;
  subject?: string;
  from?: Addr;
  sender?: Addr;
  toRecipients?: Addr[];
  ccRecipients?: Addr[];
  replyTo?: Addr[];
  receivedDateTime?: string;
  sentDateTime?: string;
  bodyPreview?: string;
  body?: { contentType?: string; content?: string };
  parentFolderId?: string;
  importance?: string;
  isDraft?: boolean;
  internetMessageId?: string;
};

const META = "id,conversationId,subject,from,sender,receivedDateTime,sentDateTime,bodyPreview,parentFolderId,importance,isDraft";
const TEXT_PREFER = { Prefer: 'outlook.body-content-type="text"' };
const PAGE = 100;

export function toSender(a: Addr | undefined): Sender {
  const address = (a?.emailAddress?.address ?? "").trim().toLowerCase();
  const name = (a?.emailAddress?.name ?? "").trim();
  return { name: name || address, address, domain: address.includes("@") ? address.split("@").pop()! : "" };
}

/** Tekst wiadomości (Graph zwraca już tekst dzięki nagłówkowi Prefer), bez nadmiaru pustych linii. */
export function bodyText(m: RawMessage, maxChars: number): string | null {
  const raw = m.body?.content;
  if (!raw) return null;
  const text = (m.body?.contentType === "html" ? raw.replace(/<[^>]+>/g, " ") : raw).replace(/\r\n/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!text) return null;
  return text.length > maxChars ? `${text.slice(0, maxChars)}…` : text;
}

/** Zakres dat zapytania (po stronie klienta też, bo wyszukiwarka Outlooka liczy daty przybliżenie). */
function dateRange(q: MailQuery, now: number): { from: Date | null; to: Date | null } {
  const froms = [q.after?.getTime(), q.newerThanDays !== undefined ? now - q.newerThanDays * 86400_000 : undefined].filter((x): x is number => x !== undefined);
  return {
    from: froms.length ? new Date(Math.max(...froms)) : null,
    to: q.olderThanDays !== undefined ? new Date(now - q.olderThanDays * 86400_000) : null,
  };
}

const kqlDate = (d: Date) => d.toISOString().slice(0, 10);
const kqlSafe = (s: string) => s.replace(/["\\]/g, " ").replace(/\s+/g, " ").trim();

/**
 * Asystent pisze zapytania jak do Gmaila („from:anna umowa”, „newer_than:30d”, „has:attachment”).
 * Tu zamiana na język wyszukiwarki Outlooka (KQL). Nieznane operatory zostają jako zwykłe słowa.
 */
export function gmailTextToKql(text: string, now = Date.now()): string {
  return kqlSafe(text)
    .split(" ")
    .map((w) => {
      let m: RegExpExecArray | null;
      if ((m = /^(newer_than|older_than):(\d+)([dmy])$/i.exec(w))) {
        const days = Number(m[2]) * (m[3].toLowerCase() === "y" ? 365 : m[3].toLowerCase() === "m" ? 30 : 1);
        return `received${m[1].toLowerCase() === "newer_than" ? ">=" : "<="}${kqlDate(new Date(now - days * 86400_000))}`;
      }
      if ((m = /^(after|before):(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/i.exec(w))) {
        return `received${m[1].toLowerCase() === "after" ? ">=" : "<"}${m[2]}-${m[3].padStart(2, "0")}-${m[4].padStart(2, "0")}`;
      }
      if (/^has:attachment$/i.test(w)) return "hasattachments:true";
      if ((m = /^(from|to|cc|subject):(.+)$/i.exec(w))) return `${m[1].toLowerCase()}:${m[2]}`;
      if (/^(in|label|is|category):/i.test(w) || /^-/.test(w)) return "";
      return w;
    })
    .filter(Boolean)
    .join(" ");
}

export function microsoftMail(fetcher: Fetcher, token: string): MailProvider {
  let folders: Promise<{ inbox: string; sent: string }> | null = null;
  const folderIds = () =>
    (folders ??= Promise.all([
      graphGet<{ id: string }>(fetcher, token, "/me/mailFolders/inbox?$select=id", "outlook-folder"),
      graphGet<{ id: string }>(fetcher, token, "/me/mailFolders/sentitems?$select=id", "outlook-folder"),
    ]).then(([i, s]) => ({ inbox: i.id, sent: s.id })));

  async function toMeta(m: RawMessage): Promise<MailMeta> {
    const f = await folderIds();
    const labelIds: string[] = [];
    if (m.parentFolderId === f.inbox) labelIds.push("INBOX");
    if (m.parentFolderId === f.sent) labelIds.push("SENT");
    if (m.importance === "high") labelIds.push("IMPORTANT");
    return {
      id: m.id,
      threadId: m.conversationId ?? m.id,
      from: toSender(m.from ?? m.sender),
      subject: m.subject?.trim() || "(bez tematu)",
      date: new Date(m.receivedDateTime ?? m.sentDateTime ?? 0),
      snippet: m.bodyPreview?.trim() || null,
      labelIds,
    };
  }

  async function rawSearch(q: MailQuery, max: number, select: string): Promise<RawMessage[]> {
    const now = Date.now();
    const { from, to } = dateRange(q, now);
    const base = q.folder ? `/me/mailFolders/${q.folder === "sent" ? "sentitems" : "inbox"}/messages` : "/me/messages";
    const params = new URLSearchParams({ $select: select, $top: String(Math.min(max, PAGE)) });
    if (q.text || q.participants?.length) {
      // Wyszukiwarka: nie łączy się z $filter ani $orderby, daty w KQL, wyniki od najnowszych.
      const kql: string[] = [];
      if (q.text) kql.push(gmailTextToKql(q.text, now));
      if (q.participants?.length) kql.push(`(${q.participants.map((p) => `participants:${kqlSafe(p)}`).join(" OR ")})`);
      if (from) kql.push(`received>=${kqlDate(from)}`);
      if (to) kql.push(`received<=${kqlDate(to)}`);
      params.set("$search", `"${kql.filter(Boolean).join(" ")}"`);
    } else {
      const f = [`receivedDateTime ge ${(from ?? new Date(now - 3650 * 86400_000)).toISOString()}`];
      if (to) f.push(`receivedDateTime le ${to.toISOString()}`);
      params.set("$filter", f.join(" and "));
      params.set("$orderby", "receivedDateTime desc");
    }
    const list = await graphList<RawMessage>(fetcher, token, `${base}?${params}`, "outlook-list", max);
    return list.filter((m) => {
      if (m.isDraft) return false;
      const at = new Date(m.receivedDateTime ?? m.sentDateTime ?? 0).getTime();
      return (!from || at >= from.getTime()) && (!to || at <= to.getTime());
    });
  }

  /** Wiadomości wątku (najstarsza pierwsza), bez wersji roboczych. */
  async function conversation(threadId: string, select: string, withText: boolean): Promise<RawMessage[]> {
    const params = new URLSearchParams({ $filter: `conversationId eq '${threadId.replace(/'/g, "''")}'`, $select: select, $top: "50" });
    const list = await graphList<RawMessage>(fetcher, token, `/me/messages?${params}`, "outlook-thread", 200, withText ? TEXT_PREFER : {});
    return list
      .filter((m) => !m.isDraft)
      .sort((a, b) => new Date(a.receivedDateTime ?? a.sentDateTime ?? 0).getTime() - new Date(b.receivedDateTime ?? b.sentDateTime ?? 0).getTime());
  }

  return {
    id: "microsoft",
    capabilities: { labels: false, categories: false, importance: true, drafts: true, trash: true, send: true },
    listLabels: async () => [],
    search: async (q, max = 50) => Promise.all((await rawSearch(q, max, META)).map(toMeta)),
    searchAddresses: async (q, max = 100) => {
      const list = await rawSearch(q, max, "id,from,sender,toRecipients,ccRecipients,receivedDateTime,sentDateTime,isDraft");
      return list.flatMap((m) => [m.from ?? m.sender, ...(m.toRecipients ?? []), ...(m.ccRecipients ?? [])].map(toSender)).filter((s) => s.address);
    },
    getMessageText: async (id, max = 4000) => bodyText(await graphGet<RawMessage>(fetcher, token, `/me/messages/${encodeURIComponent(id)}?$select=body`, "outlook-full", TEXT_PREFER), max),
    getMessageWithText: async (id, max = 8000) => {
      const m = await graphGet<RawMessage>(fetcher, token, `/me/messages/${encodeURIComponent(id)}?$select=${META},body`, "outlook-full", TEXT_PREFER);
      return { ...(await toMeta(m)), text: bodyText(m, max) };
    },
    getThreadLatest: async (threadId, max = 4000): Promise<ThreadMessage | null> => {
      const msgs = await conversation(threadId, `${META},body,replyTo,internetMessageId`, true);
      const m = msgs[msgs.length - 1];
      if (!m) return null;
      const reply = m.replyTo?.[0] ? toSender(m.replyTo[0]) : null;
      return {
        ...(await toMeta(m)),
        messageIdHeader: m.internetMessageId ?? null,
        references: null,
        replyTo: reply ? (reply.name && reply.name !== reply.address ? `${reply.name} <${reply.address}>` : reply.address) : null,
        text: bodyText(m, max),
      };
    },
    getThreadLastMeta: async (threadId) => {
      const msgs = await conversation(threadId, META, false);
      const m = msgs[msgs.length - 1];
      return m ? { ...(await toMeta(m)), count: msgs.length } : null;
    },
    getThreadMessages: async (threadId, maxMessages = 4, max = 2000) => {
      const msgs = (await conversation(threadId, max > 0 ? `${META},body` : META, max > 0)).slice(-maxMessages);
      return Promise.all(msgs.map(async (m) => ({ ...(await toMeta(m)), text: max > 0 ? bodyText(m, max) : null })));
    },
    createReplyDraft: async (threadId, d: ReplyDraft) => {
      // Outlook sam ustawia nagłówki wątku: wersja robocza odpowiedzi na ostatnią wiadomość, nic nie jest wysyłane.
      const msgs = await conversation(threadId, "id,isDraft,receivedDateTime,sentDateTime", false);
      const last = msgs[msgs.length - 1];
      if (!last) return null;
      const r = await graphWrite<{ id?: string }>(fetcher, token, "POST", `/me/messages/${encodeURIComponent(last.id)}/createReply`, "outlook-draft", {
        message: { toRecipients: [{ emailAddress: { address: d.to } }] },
        comment: d.body,
      });
      return r?.id ?? null;
    },
    trashThread: async (threadId) => {
      const msgs = await conversation(threadId, "id,isDraft,receivedDateTime,sentDateTime", false);
      for (const m of msgs) {
        await graphWrite(fetcher, token, "POST", `/me/messages/${encodeURIComponent(m.id)}/move`, "outlook-trash", { destinationId: "deleteditems" });
      }
    },
  };
}

// ── Kalendarz ───────────────────────────────────────────────────────────────

type GraphTime = { dateTime?: string; timeZone?: string };
type RawEvent = {
  id: string;
  iCalUId?: string;
  subject?: string;
  start?: GraphTime;
  end?: GraphTime;
  isAllDay?: boolean;
  isCancelled?: boolean;
  isOrganizer?: boolean;
  location?: { displayName?: string };
  showAs?: string;
  responseStatus?: { response?: string };
  seriesMasterId?: string | null;
  type?: string;
  attendees?: (Addr & { type?: string })[];
  organizer?: Addr;
  recurrence?: GraphRecurrence | null;
  originalStart?: string | null;
  body?: { contentType?: string; content?: string };
  bodyPreview?: string;
};

const EVENT = "id,iCalUId,subject,start,end,isAllDay,isCancelled,location,showAs,responseStatus,seriesMasterId,type";
/** Godziny w odpowiedziach w strefie warszawskiej (czas lokalny bez przesunięcia). */
const TZ_PREFER = { Prefer: `outlook.timezone="${MS_TZ}"` };
const MAX_EVENTS = 2000;

/** „2026-12-20T09:30:00.0000000” w czasie warszawskim → Date. */
function parseLocal(t: GraphTime | undefined): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(t?.dateTime ?? "");
  if (!m) return null;
  if (t?.timeZone && /^(utc|etc\/utc)$/i.test(t.timeZone)) return new Date(`${t.dateTime!.slice(0, 19)}Z`);
  return zonedTime(+m[1], +m[2], +m[3], +m[4], +m[5]);
}

export function toCalEvent(e: RawEvent, calendarId: string): CalEvent | null {
  if (e.isCancelled) return null;
  const start = parseLocal(e.start);
  const end = parseLocal(e.end);
  if (!start || !end) return null;
  return {
    id: e.id,
    iCalUID: e.iCalUId ?? e.id,
    calendarId,
    title: e.subject?.trim() || "(bez tytułu)",
    start,
    end,
    allDay: e.isAllDay === true,
    location: e.location?.displayName?.trim() || null,
    declined: e.responseStatus?.response === "declined",
    transparent: e.showAs === "free",
    recurringEventId: e.seriesMasterId ?? null,
  };
}

function toEditable(e: RawEvent, calendarId: string, me: string): EditableEvent | null {
  const ev = toCalEvent(e, calendarId);
  if (!ev) return null;
  return {
    ...ev,
    guestCount: (e.attendees ?? []).filter((a) => a.emailAddress?.address?.toLowerCase() !== me).length,
    recurrence: e.type === "seriesMaster" ? graphToRrule(e.recurrence) : null,
    originalStart: e.originalStart ? new Date(e.originalStart) : null,
  };
}

function timeBody(at: Date) {
  return { dateTime: warsawLocal(at), timeZone: MS_TZ };
}
/** Całodniowe: północ w Warszawie (Graph wymaga pełnych dni). */
function dayBody(at: Date) {
  const { y, m, d } = zonedDate(at);
  return { dateTime: `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}T00:00:00`, timeZone: MS_TZ };
}
const isoDay = (at: Date) => dayBody(at).dateTime.slice(0, 10);
/** Godzina w Warszawie w minutach od północy. */
const warsawMinutes = (at: Date) => {
  const [h, m] = warsawLocal(at).slice(11, 16).split(":").map(Number);
  return h * 60 + m;
};

/** Reguła RRULE, której Outlook nie umie zapisać: lepiej odmówić niż zapisać inną serię. */
function recurrenceOrFail(lines: string[], start: Date, allDay: boolean): GraphRecurrence {
  const r = rruleToGraph(lines, isoDay(start), allDay ? 0 : warsawMinutes(start));
  if (!r) throw new MicrosoftApiError(400, "calendar-recurrence");
  return r;
}

export function microsoftCalendar(fetcher: Fetcher, token: string, email: string): CalendarProvider {
  const me = email.toLowerCase();
  const eventPath = (eventId: string) => `/me/events/${encodeURIComponent(eventId)}`;
  const calPath = (calendarId: string) => `/me/calendars/${encodeURIComponent(calendarId)}`;
  const getRaw = (eventId: string, select: string, extra: Record<string, string> = {}) =>
    graphGet<RawEvent>(fetcher, token, `${eventPath(eventId)}?$select=${select}`, "calendar-get", { ...TZ_PREFER, ...extra });
  const view = (calendarId: string, from: Date, to: Date, select: string) => {
    const p = new URLSearchParams({ startDateTime: from.toISOString(), endDateTime: to.toISOString(), $select: select, $orderby: "start/dateTime", $top: "100" });
    return graphList<RawEvent>(fetcher, token, `${calPath(calendarId)}/calendarView?${p}`, "calendar-events", MAX_EVENTS, TZ_PREFER);
  };

  return {
    id: "microsoft",
    capabilities: { recurrence: true, guests: true, respond: true },
    async listCalendars(): Promise<CalendarInfo[]> {
      const list = await graphList<{ id: string; name?: string; isDefaultCalendar?: boolean; canEdit?: boolean }>(
        fetcher,
        token,
        "/me/calendars?$select=id,name,isDefaultCalendar,canEdit&$top=100",
        "calendar-list",
        250,
      );
      return list.map((c) => ({ id: c.id, name: c.name || c.id, primary: c.isDefaultCalendar === true, accessRole: c.canEdit ? "owner" : "reader" }));
    },
    async listEvents(calendarId, from, to) {
      return (await view(calendarId, from, to, EVENT)).flatMap((e) => {
        const ev = toCalEvent(e, calendarId);
        return ev ? [ev] : [];
      });
    },
    async getEvent(calendarId, eventId) {
      return toEditable(await getRaw(eventId, `${EVENT},attendees,recurrence,originalStart`), calendarId, me);
    },
    async getEventDetails(calendarId, eventId): Promise<EventDetails | null> {
      const e = await getRaw(eventId, `${EVENT},attendees,body`, TEXT_PREFER);
      const ev = toCalEvent(e, calendarId);
      if (!ev) return null;
      const attendees = (e.attendees ?? [])
        .filter((a) => a.type !== "resource" && a.emailAddress?.address && a.emailAddress.address.toLowerCase() !== me)
        .slice(0, 20)
        .map((a) => ({ name: a.emailAddress?.name?.trim() || a.emailAddress!.address!, email: a.emailAddress!.address!.toLowerCase() }));
      const raw = e.body?.content ?? "";
      const description = raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 1500) || null;
      return { ...ev, attendees, description };
    },
    async insertEvent(calendarId, ev: NewEvent) {
      // Goście tylko, gdy użytkownik ich podał (Outlook wysyła im zaproszenie); inaczej bez gości i bez powiadomień.
      const body = {
        subject: ev.title,
        start: ev.allDay ? dayBody(ev.start) : timeBody(ev.start),
        end: ev.allDay ? dayBody(ev.end) : timeBody(ev.end),
        isAllDay: ev.allDay === true,
        ...(ev.location ? { location: { displayName: ev.location } } : {}),
        ...(ev.description ? { body: { contentType: "text", content: ev.description } } : {}),
        ...(ev.recurrence ? { recurrence: recurrenceOrFail([ev.recurrence], ev.start, ev.allDay === true) } : {}),
        ...(ev.guests?.length ? { attendees: ev.guests.map((address) => ({ emailAddress: { address }, type: "required" })) } : {}),
      };
      const r = await graphWrite<RawEvent>(fetcher, token, "POST", `${calPath(calendarId)}/events`, "calendar-insert", body);
      return r ? toEditable({ ...r, ...(await getRaw(r.id, `${EVENT},attendees,recurrence,originalStart`)) }, calendarId, me) : null;
    },
    async patchEvent(calendarId, eventId, patch: EventPatch) {
      // Outlook sam powiadamia gości o zmianie terminu spotkania, które organizujesz (nie da się tego wyłączyć).
      let recurrence: GraphRecurrence | undefined;
      if (patch.recurrence) {
        const cur = await getRaw(eventId, "id,start,isAllDay,recurrence");
        const first = parseLocal(cur.start) ?? new Date();
        const startDate = cur.recurrence?.range?.startDate ?? isoDay(first);
        const r = rruleToGraph(patch.recurrence, startDate, cur.isAllDay ? 0 : warsawMinutes(first));
        if (!r) throw new MicrosoftApiError(400, "calendar-recurrence");
        recurrence = r;
      }
      const body = {
        ...(recurrence ? { recurrence } : {}),
        ...(patch.title !== undefined ? { subject: patch.title } : {}),
        ...(patch.start ? { start: timeBody(patch.start) } : {}),
        ...(patch.end ? { end: timeBody(patch.end) } : {}),
      };
      await graphWrite(fetcher, token, "PATCH", eventPath(eventId), "calendar-patch", body);
      return toEditable(await getRaw(eventId, `${EVENT},attendees,recurrence,originalStart`), calendarId, me);
    },
    async deleteEvent(_calendarId, eventId) {
      await graphWrite(fetcher, token, "DELETE", eventPath(eventId), "calendar-delete");
    },
    async addGuests(_calendarId, eventId, emails) {
      const raw = await getRaw(eventId, "id,attendees");
      const cur = raw.attendees ?? [];
      const have = new Set(cur.map((a) => a.emailAddress?.address?.toLowerCase()).filter(Boolean));
      const add = [...new Set(emails.map((e) => e.toLowerCase()))].filter((e) => !have.has(e));
      if (!add.length) return 0;
      await graphWrite(fetcher, token, "PATCH", eventPath(eventId), "calendar-add-guests", {
        attendees: [...cur, ...add.map((address) => ({ emailAddress: { address }, type: "required" }))],
      });
      return add.length;
    },
    async insertMeetingWithGuest(calendarId, ev) {
      const body = {
        subject: ev.title,
        start: timeBody(ev.start),
        end: timeBody(ev.end),
        ...(ev.description ? { body: { contentType: "text", content: ev.description } } : {}),
        attendees: [{ emailAddress: { address: ev.guestEmail }, type: "required" }],
      };
      const r = await graphWrite<RawEvent>(fetcher, token, "POST", `${calPath(calendarId)}/events`, "calendar-insert-guest", body);
      return r ? toEditable({ ...r, ...(await getRaw(r.id, `${EVENT},attendees,recurrence,originalStart`)) }, calendarId, me) : null;
    },
    async listAttendees(calendarId, from, to) {
      return (await view(calendarId, from, to, "id,attendees")).flatMap((e) =>
        (e.attendees ?? [])
          .filter((a) => a.type !== "resource" && a.emailAddress?.address && a.emailAddress.address.toLowerCase() !== me)
          .map((a) => ({ email: a.emailAddress!.address!.toLowerCase(), name: a.emailAddress?.name ?? "" })),
      );
    },
    async listInvitations(calendarId, from, to): Promise<Invitation[]> {
      return (await view(calendarId, from, to, `${EVENT},isOrganizer,organizer`)).flatMap((e) => {
        if (e.isOrganizer || e.responseStatus?.response !== "notResponded") return [];
        const ev = toCalEvent(e, calendarId);
        if (!ev) return [];
        const o = e.organizer?.emailAddress;
        return [{ id: ev.id, calendarId, title: ev.title, start: ev.start, end: ev.end, allDay: ev.allDay, organizer: o?.name || o?.address || "" }];
      });
    },
    async respondToEvent(_calendarId, eventId, response) {
      // Organizator dostaje od Outlooka informację o odpowiedzi.
      const raw = await getRaw(eventId, "id,isOrganizer");
      if (raw.isOrganizer) return false;
      await graphWrite(fetcher, token, "POST", `${eventPath(eventId)}/${response === "accepted" ? "accept" : "decline"}`, "calendar-respond", { sendResponse: true });
      return true;
    },
  };
}
