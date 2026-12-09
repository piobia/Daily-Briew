import { zonedTime } from "../time";
import { googleGet, type Fetcher } from "./http";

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
  attendees?: { self?: boolean; responseStatus?: string }[];
};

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

export async function listEvents(fetcher: Fetcher, token: string, calendarId: string, from: Date, to: Date): Promise<CalEvent[]> {
  const params = new URLSearchParams({
    singleEvents: "true",
    orderBy: "startTime",
    timeMin: from.toISOString(),
    timeMax: to.toISOString(),
    maxResults: "250",
  });
  const r = await googleGet<{ items?: RawEvent[] }>(
    fetcher,
    token,
    `${CAL}/calendars/${encodeURIComponent(calendarId)}/events?${params}`,
    "calendar-events",
  );
  return (r.items ?? []).flatMap((e) => {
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
  };
}
