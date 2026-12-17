import { zonedTime } from "../time";
import { googleGet, googleWrite, type Fetcher } from "./http";

const CAL = "https://www.googleapis.com/calendar/v3";

export type CalendarInfo = { id: string; name: string; primary: boolean; accessRole: string };

export type CalEvent = {
  id: string;
  iCalUID: string;
  calendarId: string;
  title: string;
  start: Date;
  end: Date;
  allDay: boolean;
  location: string | null;
  /** Odrzucone zaproszenie: nie liczy się do konfliktów. */
  declined: boolean;
  /** „Dostępny” w kalendarzu: nie blokuje czasu. */
  transparent: boolean;
  /** Wystąpienie serii: id całej serii (wydarzenia głównego), inaczej null. */
  recurringEventId: string | null;
};

type RawTime = { dateTime?: string; date?: string };
type RawEvent = {
  id: string;
  iCalUID?: string;
  status?: string;
  summary?: string;
  location?: string;
  transparency?: string;
  start?: RawTime;
  end?: RawTime;
  attendees?: { self?: boolean; responseStatus?: string; email?: string; displayName?: string }[];
  description?: string;
  recurringEventId?: string;
  recurrence?: string[];
  originalStartTime?: RawTime;
};

/**
 * Wydarzenie do zmian: wiemy, czy ma gości (wtedy ostrzegamy, że nie dostaną powiadomienia).
 * Dla wydarzenia głównego serii `recurrence` to jego reguły (RRULE/EXDATE…), dla wystąpienia
 * `originalStart` to pierwotny początek tego wystąpienia w serii.
 */
export type EditableEvent = CalEvent & { guestCount: number; recurrence: string[] | null; originalStart: Date | null };

export async function listCalendars(fetcher: Fetcher, token: string): Promise<CalendarInfo[]> {
  const r = await googleGet<{ items?: { id: string; summary?: string; summaryOverride?: string; primary?: boolean; accessRole?: string }[] }>(
    fetcher,
    token,
    `${CAL}/users/me/calendarList?minAccessRole=reader&maxResults=250`,
    "calendar-list",
  );
  return (r.items ?? []).map((c) => ({
    id: c.id,
    name: c.summaryOverride || c.summary || c.id,
    primary: c.primary === true,
    accessRole: c.accessRole ?? "reader",
  }));
}

const MAX_EVENT_PAGES = 20;

export async function listEvents(fetcher: Fetcher, token: string, calendarId: string, from: Date, to: Date): Promise<CalEvent[]> {
  const params = new URLSearchParams({
    singleEvents: "true",
    orderBy: "startTime",
    timeMin: from.toISOString(),
    timeMax: to.toISOString(),
    maxResults: "250",
  });
  // Długi zakres (np. prośba o spotkanie na rok) ma więcej niż 250 wydarzeń: pobieramy kolejne strony,
  // inaczej zajęte terminy z dalszych miesięcy wyglądałyby na wolne.
  const items: RawEvent[] = [];
  for (let page = 0; page < MAX_EVENT_PAGES; page++) {
    const r = await googleGet<{ items?: RawEvent[]; nextPageToken?: string }>(
      fetcher,
      token,
      `${CAL}/calendars/${encodeURIComponent(calendarId)}/events?${params}`,
      "calendar-events",
    );
    items.push(...(r.items ?? []));
    if (!r.nextPageToken) break;
    params.set("pageToken", r.nextPageToken);
  }
  return items.flatMap((e) => {
    const ev = toCalEvent(e, calendarId);
    return ev ? [ev] : [];
  });
}

function parseTime(t: RawTime | undefined): { at: Date; allDay: boolean } | null {
  if (t?.dateTime) return { at: new Date(t.dateTime), allDay: false };
  if (t?.date) {
    const [y, m, d] = t.date.split("-").map(Number);
    return { at: zonedTime(y, m, d), allDay: true };
  }
  return null;
}

export function toCalEvent(e: RawEvent, calendarId: string): CalEvent | null {
  if (e.status === "cancelled") return null;
  const start = parseTime(e.start);
  const end = parseTime(e.end);
  if (!start || !end) return null;
  return {
    id: e.id,
    iCalUID: e.iCalUID ?? e.id,
    calendarId,
    title: e.summary?.trim() || "(bez tytułu)",
    start: start.at,
    end: end.at,
    allDay: start.allDay,
    location: e.location ?? null,
    declined: e.attendees?.some((a) => a.self && a.responseStatus === "declined") ?? false,
    transparent: e.transparency === "transparent",
    recurringEventId: e.recurringEventId ?? null,
  };
}

/*
 * Zapisy w kalendarzu (etap 6). Zawsze sendUpdates=none: aplikacja nie wysyła
 * zaproszeń ani powiadomień i nigdy nie dodaje gości.
 */
const NO_UPDATES = "sendUpdates=none";

function eventUrl(calendarId: string, eventId?: string) {
  const base = `${CAL}/calendars/${encodeURIComponent(calendarId)}/events`;
  return eventId ? `${base}/${encodeURIComponent(eventId)}` : base;
}

function toEditable(e: RawEvent, calendarId: string): EditableEvent | null {
  const ev = toCalEvent(e, calendarId);
  if (!ev) return null;
  return {
    ...ev,
    guestCount: (e.attendees ?? []).filter((a) => !a.self).length,
    recurrence: e.recurrence?.length ? e.recurrence : null,
    originalStart: parseTime(e.originalStartTime)?.at ?? null,
  };
}

export async function getEvent(fetcher: Fetcher, token: string, calendarId: string, eventId: string): Promise<EditableEvent | null> {
  const e = await googleGet<RawEvent>(fetcher, token, eventUrl(calendarId, eventId), "calendar-get");
  return toEditable(e, calendarId);
}

/** Szczegóły do notatki przed spotkaniem: goście (bez Ciebie) i opis (skrócony). */
export type EventDetails = CalEvent & { attendees: { name: string; email: string }[]; description: string | null };

export async function getEventDetails(fetcher: Fetcher, token: string, calendarId: string, eventId: string): Promise<EventDetails | null> {
  const e = await googleGet<RawEvent>(fetcher, token, eventUrl(calendarId, eventId), "calendar-get");
  const ev = toCalEvent(e, calendarId);
  if (!ev) return null;
  const attendees = (e.attendees ?? [])
    .filter((a) => !a.self && a.email && !a.email.endsWith("resource.calendar.google.com"))
    .slice(0, 20)
    .map((a) => ({ name: a.displayName?.trim() || a.email!, email: a.email!.toLowerCase() }));
  const description = e.description ? e.description.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 1500) || null : null;
  return { ...ev, attendees, description };
}

export type NewEvent = { title: string; start: Date; end: Date; location?: string | null; description?: string | null; recurrence?: string | null; guests?: string[] };

function timeBody(at: Date) {
  return { dateTime: at.toISOString(), timeZone: "Europe/Warsaw" };
}

export async function insertEvent(fetcher: Fetcher, token: string, calendarId: string, ev: NewEvent): Promise<EditableEvent | null> {
  // Goście tylko wtedy, gdy użytkownik ich podał (Google wysyła im zaproszenie); inaczej bez attendees i bez powiadomień.
  const guests = ev.guests?.length ? ev.guests : null;
  const body = {
    summary: ev.title,
    start: timeBody(ev.start),
    end: timeBody(ev.end),
    ...(ev.location ? { location: ev.location } : {}),
    ...(ev.description ? { description: ev.description } : {}),
    ...(ev.recurrence ? { recurrence: [ev.recurrence] } : {}),
    ...(guests ? { attendees: guests.map((email) => ({ email })) } : {}),
  };
  const r = await googleWrite<RawEvent>(fetcher, token, "POST", `${eventUrl(calendarId)}?${guests ? "sendUpdates=all" : NO_UPDATES}`, "calendar-insert", body);
  return r ? toEditable(r, calendarId) : null;
}

export async function patchEvent(
  fetcher: Fetcher,
  token: string,
  calendarId: string,
  eventId: string,
  patch: { title?: string; start?: Date; end?: Date; recurrence?: string[] },
  /** Zmiana terminu spotkania z innym użytkownikiem: goście dostają od Google aktualizację. */
  notifyGuests = false,
): Promise<EditableEvent | null> {
  const body = {
    ...(patch.recurrence ? { recurrence: patch.recurrence } : {}),
    ...(patch.title !== undefined ? { summary: patch.title } : {}),
    ...(patch.start ? { start: timeBody(patch.start) } : {}),
    ...(patch.end ? { end: timeBody(patch.end) } : {}),
  };
  const r = await googleWrite<RawEvent>(fetcher, token, "PATCH", `${eventUrl(calendarId, eventId)}?${notifyGuests ? "sendUpdates=all" : NO_UPDATES}`, "calendar-patch", body);
  return r ? toEditable(r, calendarId) : null;
}

export async function deleteEvent(fetcher: Fetcher, token: string, calendarId: string, eventId: string, notifyGuests = false): Promise<void> {
  // Gość z zakładki „Spotkanie” dostaje od Google odwołanie; wszystko inne bez powiadomień.
  await googleWrite(fetcher, token, "DELETE", `${eventUrl(calendarId, eventId)}?${notifyGuests ? "sendUpdates=all" : NO_UPDATES}`, "calendar-delete");
}

/** Dopisuje gości do istniejącego wpisu (dotychczasowi zostają); Google wysyła zaproszenie tylko nowym. */
export async function addGuests(fetcher: Fetcher, token: string, calendarId: string, eventId: string, emails: string[]): Promise<number> {
  const raw = await googleGet<RawEvent>(fetcher, token, eventUrl(calendarId, eventId), "calendar-get");
  const cur = (raw.attendees ?? []).filter((a) => a.email).map((a) => ({ email: a.email!, ...(a.displayName ? { displayName: a.displayName } : {}), ...(a.responseStatus ? { responseStatus: a.responseStatus } : {}) }));
  const have = new Set(cur.map((a) => a.email.toLowerCase()));
  const add = [...new Set(emails.map((e) => e.toLowerCase()))].filter((e) => !have.has(e));
  if (!add.length) return 0;
  await googleWrite(fetcher, token, "PATCH", `${eventUrl(calendarId, eventId)}?sendUpdates=all`, "calendar-add-guests", { attendees: [...cur, ...add.map((email) => ({ email }))] });
  return add.length;
}

/**
 * Wyjątek od zasady „bez gości” (decyzja Piotra, tylko zakładka „Spotkanie”): umówione
 * spotkanie z jedną osobą, która dostaje zaproszenie Google do swojego kalendarza.
 */
export async function insertMeetingWithGuest(fetcher: Fetcher, token: string, calendarId: string, ev: NewEvent & { guestEmail: string }): Promise<EditableEvent | null> {
  const body = {
    summary: ev.title,
    start: timeBody(ev.start),
    end: timeBody(ev.end),
    ...(ev.description ? { description: ev.description } : {}),
    attendees: [{ email: ev.guestEmail }],
  };
  const r = await googleWrite<RawEvent>(fetcher, token, "POST", `${eventUrl(calendarId)}?sendUpdates=all`, "calendar-insert-guest", body);
  return r ? toEditable(r, calendarId) : null;
}

/** Goście wydarzeń z zakresu (adres i nazwa) do podpowiedzi kontaktów. */
export async function listAttendees(fetcher: Fetcher, token: string, calendarId: string, from: Date, to: Date): Promise<{ email: string; name: string }[]> {
  const params = new URLSearchParams({ singleEvents: "true", timeMin: from.toISOString(), timeMax: to.toISOString(), maxResults: "250", fields: "items(attendees(email,displayName,self,resource))" });
  const r = await googleGet<{ items?: { attendees?: { email?: string; displayName?: string; self?: boolean; resource?: boolean }[] }[] }>(
    fetcher,
    token,
    `${CAL}/calendars/${encodeURIComponent(calendarId)}/events?${params}`,
    "calendar-attendees",
  );
  return (r.items ?? []).flatMap((e) => (e.attendees ?? []).filter((a) => a.email && !a.self && !a.resource).map((a) => ({ email: a.email!.toLowerCase(), name: a.displayName ?? "" })));
}

/** Zaproszenie z Kalendarza Google, na które jeszcze nie odpowiedziałem (organizator to ktoś inny). */
export type Invitation = { id: string; calendarId: string; title: string; start: Date; end: Date; allDay: boolean; organizer: string };

type RawInvite = RawEvent & { organizer?: { email?: string; displayName?: string; self?: boolean } };

export async function listInvitations(fetcher: Fetcher, token: string, calendarId: string, from: Date, to: Date): Promise<Invitation[]> {
  const params = new URLSearchParams({
    singleEvents: "true",
    orderBy: "startTime",
    timeMin: from.toISOString(),
    timeMax: to.toISOString(),
    maxResults: "250",
    fields: "items(id,status,summary,start,end,attendees(self,responseStatus),organizer(email,displayName,self))",
  });
  const r = await googleGet<{ items?: RawInvite[] }>(fetcher, token, `${CAL}/calendars/${encodeURIComponent(calendarId)}/events?${params}`, "calendar-invitations");
  return (r.items ?? []).flatMap((e) => {
    if (e.organizer?.self) return [];
    if (!e.attendees?.some((a) => a.self && a.responseStatus === "needsAction")) return [];
    const ev = toCalEvent(e, calendarId);
    if (!ev) return [];
    return [{ id: ev.id, calendarId, title: ev.title, start: ev.start, end: ev.end, allDay: ev.allDay, organizer: e.organizer?.displayName || e.organizer?.email || "" }];
  });
}

/**
 * Moja odpowiedź na zaproszenie (Akceptuję / Odrzucam): zmieniamy tylko własną pozycję na liście gości,
 * a organizator dostaje od Google informację o odpowiedzi.
 */
export async function respondToEvent(fetcher: Fetcher, token: string, calendarId: string, eventId: string, response: "accepted" | "declined"): Promise<boolean> {
  const raw = await googleGet<RawEvent>(fetcher, token, eventUrl(calendarId, eventId), "calendar-get");
  const list = raw.attendees ?? [];
  if (!list.some((a) => a.self)) return false;
  const attendees = list.map((a) => (a.self ? { ...a, responseStatus: response } : a));
  await googleWrite(fetcher, token, "PATCH", `${eventUrl(calendarId, eventId)}?sendUpdates=all`, "calendar-respond", { attendees });
  return true;
}
