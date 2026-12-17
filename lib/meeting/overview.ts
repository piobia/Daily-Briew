import { accessTokenFor } from "../accounts/access";
import type { Deps as DataDeps } from "../data/preview";
import { listInvitations } from "../google/calendar";
import { errorFields, log } from "../log";
import type { InviteRecord, MeetingRecord, Stores } from "../store/types";
import { inviteView, listInvites } from "./invites";
import { meetingGroup } from "./manage";

/**
 * Karta „Spotkania”: jedna lista na zakładkę.
 * - Organizuję: moje zaproszenia do użytkowników aplikacji + prośby o termin wysłane mailem.
 * - Zaproszenia: zaproszenia od użytkowników aplikacji + zaproszenia z Kalendarza Google bez mojej odpowiedzi.
 * Minione, odwołane i odmówione trafiają do archiwum (archived: true).
 */
export type MeetingItem = {
  kind: "invite" | "request" | "google";
  id: string;
  title: string;
  /** Druga strona (adres) albo organizator spoza aplikacji. */
  who: string;
  start: string | null;
  end: string | null;
  /** pending, confirmed, change_requested, declined, cancelled, choose (wybierz termin), expired. */
  status: string;
  change: { start: string; end: string; note: string | null } | null;
  note: string | null;
  agenda: string | null;
  archived: boolean;
  /** Zaproszenie Google: gdzie odpowiedzieć. */
  google?: { accountId: string; calendarId: string };
};

const GOOGLE_DAYS = 30;

function fromInvite(r: InviteRecord, now: Date): MeetingItem {
  const v = inviteView(r, now);
  return {
    kind: "invite",
    id: v.id,
    title: v.title,
    who: v.peerEmail,
    start: v.start,
    end: v.end,
    status: v.status,
    change: v.change,
    note: v.note,
    agenda: v.agenda,
    archived: v.past || v.status === "cancelled" || v.status === "declined",
  };
}

function fromRequest(m: MeetingRecord, now: Date): MeetingItem {
  const g = meetingGroup(m, now);
  const status = m.status === "cancelled" ? "cancelled" : g === "minione" ? (m.status === "booked" ? "confirmed" : "expired") : g === "wybierz" ? "choose" : g === "umowione" ? (m.change ? "change_requested" : "confirmed") : "pending";
  return {
    kind: "request",
    id: m.id,
    title: m.title,
    who: m.inviteeEmail,
    start: m.booked?.start ?? null,
    end: m.booked?.end ?? null,
    status,
    change: m.change && g === "umowione" ? { start: m.change.start, end: m.change.end, note: m.change.note } : null,
    note: m.inviteeNote,
    agenda: m.agenda ?? null,
    archived: g === "minione",
  };
}

async function googleInvitations(stores: Stores, data: DataDeps, skip: Set<string>, now: Date): Promise<MeetingItem[]> {
  const out: MeetingItem[] = [];
  const to = new Date(now.getTime() + GOOGLE_DAYS * 86400_000);
  for (const account of await stores.accounts.list()) {
    if (account.status === "needs_reconnect") continue;
    const cal = account.calendars.find((c) => c.primary)?.id;
    if (!cal) continue;
    try {
      const token = await accessTokenFor(data, account);
      for (const e of await listInvitations(data.fetcher, token, cal, now, to)) {
        if (skip.has(e.id) || e.allDay) continue;
        skip.add(e.id);
        out.push({ kind: "google", id: e.id, title: e.title, who: e.organizer, start: e.start.toISOString(), end: e.end.toISOString(), status: "pending", change: null, note: null, agenda: null, archived: false, google: { accountId: account.id, calendarId: cal } });
      }
    } catch (err) {
      log("WARNING", "invite.google-list.error", errorFields(err));
    }
  }
  return out;
}

const byStart = (a: MeetingItem, b: MeetingItem) => (a.start ?? "9999").localeCompare(b.start ?? "9999");

export async function meetingsOverview(stores: Stores, data: DataDeps, now: Date): Promise<{ organizing: MeetingItem[]; invited: MeetingItem[] }> {
  const invites = await listInvites(stores, now);
  const requests = (await stores.meetings.list()).filter((m) => m.status !== "draft" && m.expireAt > new Date(now.getTime() - 30 * 86400_000));
  const organizing = [...invites.filter((r) => r.role === "organizer").map((r) => fromInvite(r, now)), ...requests.map((m) => fromRequest(m, now))].sort(byStart);
  const mine = invites.filter((r) => r.role === "invitee");
  const skip = new Set(mine.map((r) => r.eventId).filter((x): x is string => !!x));
  const invited = [...mine.map((r) => fromInvite(r, now)), ...(await googleInvitations(stores, data, skip, now))].sort(byStart);
  return { organizing, invited };
}
