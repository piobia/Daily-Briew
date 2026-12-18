import * as cal from "../google/calendar";
import * as gmail from "../google/gmail";
import type { Fetcher } from "../google/http";
import type { CalendarProvider, MailProvider, MailQuery } from "./types";

/**
 * Wtyczka Google (etap 3): Gmail i Kalendarz Google za wspólnymi kontraktami.
 * Opakowuje dotychczasowy kod z lib/google bez zmiany działania.
 */

/** MailQuery → zapytanie wyszukiwarki Gmaila. */
export function gmailQuery(q: MailQuery): string {
  const parts: string[] = [];
  const labels = (q.orLabels ?? []).map(gmail.labelQueryName).filter(Boolean);
  if (q.folder) {
    const where = `in:${q.folder}`;
    parts.push(labels.length ? `{${where} ${labels.map((l) => `label:${l}`).join(" ")}}` : where);
  }
  for (const c of q.skip ?? []) parts.push(`-category:${c}`);
  if (q.after) parts.push(`after:${Math.floor(q.after.getTime() / 1000)}`);
  if (q.olderThanDays !== undefined) parts.push(`older_than:${q.olderThanDays}d`);
  if (q.newerThanDays !== undefined) parts.push(`newer_than:${q.newerThanDays}d`);
  if (q.participants?.length) parts.push(`{${q.participants.flatMap((e) => [`from:${e}`, `to:${e}`]).join(" ")}}`);
  if (q.text) parts.push(q.text);
  return parts.join(" ");
}

export function googleMail(fetcher: Fetcher, token: string): MailProvider {
  return {
    id: "google",
    capabilities: { labels: true, categories: true, importance: true, drafts: true, trash: true, send: true },
    listLabels: () => gmail.listLabels(fetcher, token),
    search: (q, max) => gmail.listMessages(fetcher, token, gmailQuery(q), max),
    searchAddresses: (q, max) => gmail.listMessageAddresses(fetcher, token, gmailQuery(q), max),
    getMessageText: (id, max) => gmail.getMessageText(fetcher, token, id, max),
    getMessageWithText: (id, max) => gmail.getMessageWithText(fetcher, token, id, max),
    getThreadLatest: (threadId, max) => gmail.getThreadLatest(fetcher, token, threadId, max),
    getThreadLastMeta: (threadId) => gmail.getThreadLastMeta(fetcher, token, threadId),
    getThreadMessages: (threadId, maxMessages, max) => gmail.getThreadMessages(fetcher, token, threadId, maxMessages, max),
    createReplyDraft: (threadId, d) => gmail.createReplyDraft(fetcher, token, threadId, gmail.buildReplyMime(d)),
    trashThread: (threadId) => gmail.trashThread(fetcher, token, threadId),
  };
}

export function googleCalendar(fetcher: Fetcher, token: string): CalendarProvider {
  return {
    id: "google",
    capabilities: { recurrence: true, guests: true, respond: true },
    listCalendars: () => cal.listCalendars(fetcher, token),
    listEvents: (calendarId, from, to) => cal.listEvents(fetcher, token, calendarId, from, to),
    getEvent: (calendarId, eventId) => cal.getEvent(fetcher, token, calendarId, eventId),
    getEventDetails: (calendarId, eventId) => cal.getEventDetails(fetcher, token, calendarId, eventId),
    insertEvent: (calendarId, ev) => cal.insertEvent(fetcher, token, calendarId, ev),
    patchEvent: (calendarId, eventId, patch, notify) => cal.patchEvent(fetcher, token, calendarId, eventId, patch, notify),
    deleteEvent: (calendarId, eventId, notify) => cal.deleteEvent(fetcher, token, calendarId, eventId, notify),
    addGuests: (calendarId, eventId, emails) => cal.addGuests(fetcher, token, calendarId, eventId, emails),
    insertMeetingWithGuest: (calendarId, ev) => cal.insertMeetingWithGuest(fetcher, token, calendarId, ev),
    listAttendees: (calendarId, from, to) => cal.listAttendees(fetcher, token, calendarId, from, to),
    listInvitations: (calendarId, from, to) => cal.listInvitations(fetcher, token, calendarId, from, to),
    respondToEvent: (calendarId, eventId, response) => cal.respondToEvent(fetcher, token, calendarId, eventId, response),
  };
}
