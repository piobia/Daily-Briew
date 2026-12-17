import { randomBytes } from "node:crypto";
import { accessTokenFor, NeedsReconnectError } from "../accounts/access";
import { freeSlots } from "../commands/tools";
import type { Deps as DataDeps } from "../data/preview";
import { deleteEvent, patchEvent, respondToEvent } from "../google/calendar";
import { GoogleApiError } from "../google/http";
import { errorFields, log } from "../log";
import { sendToAll, type PushSender } from "../push";
import { NoUserSpaceError } from "../store/hub";
import type { AccountRecord, ChangeRequest, DataHub, InviteRecord, InviteStatus, Stores, TimeRange } from "../store/types";
import { ctxFor, slotStarts, spreadSlots } from "./request";

/*
 * Spotkania między użytkownikami aplikacji („Organizuję” / „Zaproszenia”).
 * Każda strona ma własną kopię zaproszenia (ten sam id). Zmiany robi wyłącznie serwer,
 * zawsze w imieniu zalogowanej strony i zawsze w jej roli:
 * - zaproszony: Potwierdzam, Poproś o inny termin (z notatką), Odmów, Wycofaj prośbę,
 * - organizator: Zatwierdź zmianę, Zostaw obecny termin, Zaproponuj inny termin, Odwołaj.
 * Termin w kalendarzu zmienia tylko organizator (Google wysyła aktualizację gościom).
 */

const DAY = 86400_000;
/** Zaproszenie znika z list miesiąc po spotkaniu. */
export const INVITE_KEEP_MS = 30 * DAY;
export const MAX_NOTE = 300;
/** Propozycje wolnych terminów organizatora dla zaproszonego. */
export const MAX_SUGGESTIONS = 12;
export const SUGGEST_DAYS = 14;

export type Me = { uid: string; stores: Stores };
export type InviteDeps = { hub: DataHub; push: PushSender | null; dataFor: (stores: Stores) => DataDeps; now: Date };

export type InviteOp =
  | { op: "confirm" }
  | { op: "decline"; note?: string | null }
  | { op: "request_change"; start: string; end?: string | null; note?: string | null }
  | { op: "withdraw_change" }
  | { op: "approve_change" }
  | { op: "keep" }
  | { op: "reschedule"; start: string; end?: string | null }
  | { op: "cancel" };

const INVITEE_OPS = new Set<InviteOp["op"]>(["confirm", "decline", "request_change", "withdraw_change"]);

export const cleanNote = (raw: string | null | undefined): string | null =>
  (raw ?? "")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ")
    .trim()
    .slice(0, MAX_NOTE) || null;

const newId = () => randomBytes(16).toString("hex");

async function storesOf(hub: DataHub, uid: string): Promise<Stores | null> {
  try {
    return await hub.forUser(uid);
  } catch (e) {
    if (e instanceof NoUserSpaceError) return null;
    throw e;
  }
}

async function notify(stores: Stores | null, push: PushSender | null, title: string, body: string, tab: "organizuje" | "zaproszenia") {
  if (!stores || !push) return;
  try {
    // Bez tytułu spotkania i adresów w treści powiadomienia (jak w całej aplikacji).
    await sendToAll(stores.push, push, { title, body, url: `/?spotkania=${tab}`, tag: `invite-${tab}`, actions: false });
  } catch (err) {
    log("WARNING", "invite.push.error", errorFields(err));
  }
}

/**
 * Po dodaniu wpisu z gośćmi (albo umówieniu spotkania): każdy gość, który jest użytkownikiem aplikacji,
 * dostaje zaproszenie w zakładce „Zaproszenia”. Pozostali goście dostają jak dotąd tylko zaproszenie Google.
 */
export async function createInvites(
  deps: Pick<InviteDeps, "hub" | "push" | "now">,
  me: Me,
  p: { guests: string[]; title: string; start: string; end: string; agenda?: string | null; organizerEmail: string; event: InviteRecord["event"]; status?: "pending" | "confirmed" },
): Promise<number> {
  let made = 0;
  const seen = new Set<string>();
  for (const raw of p.guests) {
    const email = raw.trim().toLowerCase();
    if (!email || seen.has(email)) continue;
    seen.add(email);
    const user = await deps.hub.global.users.findByEmail(email);
    if (!user || user.id === me.uid) continue;
    const theirs = await storesOf(deps.hub, user.id);
    if (!theirs) continue;
    const status = p.status ?? "pending";
    const base: Omit<InviteRecord, "role" | "peerUid" | "peerEmail" | "myEmail" | "event"> = {
      id: newId(),
      title: p.title.trim().slice(0, 200) || "Spotkanie",
      start: p.start,
      end: p.end,
      agenda: p.agenda?.trim().slice(0, 2000) || null,
      status,
      baseStatus: status,
      change: null,
      note: null,
      eventId: p.event?.eventId ?? null,
      createdAt: deps.now,
      updatedAt: deps.now,
      expireAt: new Date(new Date(p.end).getTime() + INVITE_KEEP_MS),
    };
    await me.stores.invites.put({ ...base, role: "organizer", peerUid: user.id, peerEmail: email, myEmail: p.organizerEmail.toLowerCase(), event: p.event });
    await theirs.invites.put({ ...base, role: "invitee", peerUid: me.uid, peerEmail: p.organizerEmail.toLowerCase(), myEmail: email, event: null });
    await notify(theirs, deps.push, "Nowe zaproszenie na spotkanie", status === "confirmed" ? "Masz potwierdzone spotkanie. Zobacz w Zaproszeniach." : "Potwierdź albo poproś o inny termin.", "zaproszenia");
    made++;
  }
  if (made) log("INFO", "invite.created", { count: made });
  return made;
}

/** Widok zaproszenia dla przeglądarki (bez id użytkowników i danych kalendarza). */
export type InviteView = {
  id: string;
  role: InviteRecord["role"];
  peerEmail: string;
  title: string;
  start: string;
  end: string;
  agenda: string | null;
  status: InviteStatus;
  change: { start: string; end: string; note: string | null } | null;
  note: string | null;
  past: boolean;
};

export function inviteView(r: InviteRecord, now: Date): InviteView {
  return {
    id: r.id,
    role: r.role,
    peerEmail: r.peerEmail,
    title: r.title,
    start: r.start,
    end: r.end,
    agenda: r.agenda,
    status: r.status,
    change: r.change ? { start: r.change.start, end: r.change.end, note: r.change.note } : null,
    note: r.note,
    past: new Date(r.end) <= now,
  };
}

/** Moje zaproszenia (bez wygasłych), najbliższe pierwsze. */
export async function listInvites(stores: Stores, now: Date): Promise<InviteRecord[]> {
  return (await stores.invites.list()).filter((r) => r.expireAt > now).sort((a, b) => a.start.localeCompare(b.start));
}

async function tokenFor(data: DataDeps, account: AccountRecord): Promise<string> {
  try {
    return await accessTokenFor(data, account);
  } catch (e) {
    if (e instanceof NeedsReconnectError) throw new InviteError(`Konto „${account.label}” trzeba podłączyć ponownie.`);
    throw e;
  }
}

export class InviteError extends Error {}

/** Termin z prośby: w przyszłości, z tą samą długością spotkania (gdy nie podano końca). */
function range(r: InviteRecord, start: string, end: string | null | undefined, now: Date): TimeRange {
  const s = new Date(start);
  if (Number.isNaN(s.getTime())) throw new InviteError("Nieprawidłowy termin.");
  if (s <= now) throw new InviteError("Ten termin już minął.");
  const len = new Date(r.end).getTime() - new Date(r.start).getTime();
  const e = end ? new Date(end) : new Date(s.getTime() + len);
  if (Number.isNaN(e.getTime()) || e <= s || e.getTime() - s.getTime() > DAY) throw new InviteError("Nieprawidłowy koniec spotkania.");
  if (s.getTime() - now.getTime() > 400 * DAY) throw new InviteError("Za odległy termin.");
  return { start: s.toISOString(), end: e.toISOString() };
}

/** Wpis organizatora w Google: przesunięcie albo usunięcie, z powiadomieniem gości. */
async function organizerEvent(deps: InviteDeps, me: Me, r: InviteRecord, what: { move: TimeRange } | { remove: true }): Promise<boolean> {
  if (!r.event) return false;
  const account = await me.stores.accounts.get(r.event.accountId);
  if (!account) throw new InviteError("Konto, w którego kalendarzu jest to spotkanie, nie jest już podłączone.");
  const data = deps.dataFor(me.stores);
  const token = await tokenFor(data, account);
  try {
    if ("move" in what) await patchEvent(data.fetcher, token, r.event.calendarId, r.event.eventId, { start: new Date(what.move.start), end: new Date(what.move.end) }, true);
    else await deleteEvent(data.fetcher, token, r.event.calendarId, r.event.eventId, true);
    return true;
  } catch (e) {
    if (e instanceof GoogleApiError && (e.status === 404 || e.status === 410)) {
      if ("move" in what) throw new InviteError("Tego wpisu nie ma już w Twoim kalendarzu.");
      return false;
    }
    throw e;
  }
}

/** Odpowiedź zaproszonego także w Kalendarzu Google (najlepiej jak się da: brak wpisu nie jest błędem). */
async function rsvp(deps: InviteDeps, me: Me, r: InviteRecord, response: "accepted" | "declined"): Promise<void> {
  if (!r.eventId) return;
  try {
    const account = (await me.stores.accounts.list()).find((a) => a.email.toLowerCase() === r.myEmail);
    if (!account) return;
    const data = deps.dataFor(me.stores);
    const token = await accessTokenFor(data, account);
    const cal = account.calendars.find((c) => c.primary)?.id ?? "primary";
    await respondToEvent(data.fetcher, token, cal, r.eventId, response);
  } catch (err) {
    log("WARNING", "invite.rsvp.error", errorFields(err));
  }
}

/**
 * Jedna zmiana zaproszenia. Rola i dozwolony stan są sprawdzane tutaj, nie w przeglądarce.
 * Obie kopie dostają ten sam stan; druga strona dostaje powiadomienie.
 */
export async function applyInviteOp(deps: InviteDeps, me: Me, id: string, input: InviteOp): Promise<InviteRecord> {
  const r = await me.stores.invites.get(id);
  if (!r || r.expireAt <= deps.now) throw new InviteError("Tego zaproszenia już nie ma.");
  const invitee = r.role === "invitee";
  if (INVITEE_OPS.has(input.op) !== invitee) throw new InviteError(invitee ? "Termin zmienia tylko organizator. Możesz poprosić o inny termin." : "To może zrobić tylko osoba zaproszona.");
  if (r.status === "cancelled") throw new InviteError("To spotkanie zostało odwołane.");
  if (new Date(r.end) <= deps.now && input.op !== "cancel") throw new InviteError("To spotkanie już się odbyło.");
  const now = deps.now;
  let patch: Partial<InviteRecord>;
  let msg: { title: string; body: string } | null = null;

  switch (input.op) {
    case "confirm":
      if (r.status !== "pending") throw new InviteError(r.status === "confirmed" ? "To spotkanie jest już potwierdzone." : "Teraz nie da się tego potwierdzić.");
      patch = { status: "confirmed", baseStatus: "confirmed" };
      msg = { title: "Spotkanie potwierdzone", body: "Zaproszona osoba potwierdziła termin." };
      await rsvp(deps, me, r, "accepted");
      break;
    case "decline":
      if (r.status === "declined") throw new InviteError("Już odmówiono.");
      patch = { status: "declined", change: null, note: cleanNote(input.note) };
      msg = { title: "Odmowa udziału w spotkaniu", body: "Zaproszona osoba nie weźmie udziału." };
      await rsvp(deps, me, r, "declined");
      break;
    case "request_change": {
      if (r.status !== "pending" && r.status !== "confirmed") throw new InviteError(r.status === "change_requested" ? "Prośba o zmianę już czeka na decyzję organizatora." : "Teraz nie da się poprosić o zmianę.");
      const t = range(r, input.start, input.end, now);
      if (t.start === r.start && t.end === r.end) throw new InviteError("To jest obecny termin.");
      const change: ChangeRequest = { ...t, note: cleanNote(input.note), at: now };
      patch = { status: "change_requested", baseStatus: r.status, change };
      msg = { title: "Prośba o zmianę terminu", body: "Zaproszona osoba prosi o inny termin. Zatwierdź albo zostaw obecny." };
      break;
    }
    case "withdraw_change":
      if (r.status !== "change_requested") throw new InviteError("Nie ma prośby do wycofania.");
      patch = { status: r.baseStatus, change: null };
      msg = { title: "Prośba o zmianę wycofana", body: "Obowiązuje dotychczasowy termin." };
      break;
    case "approve_change": {
      if (r.status !== "change_requested" || !r.change) throw new InviteError("Nie ma prośby o zmianę.");
      if (new Date(r.change.start) <= now) throw new InviteError("Proponowany termin już minął.");
      const t = { start: r.change.start, end: r.change.end };
      await organizerEvent(deps, me, r, { move: t });
      patch = { ...t, status: "confirmed", baseStatus: "confirmed", change: null, expireAt: new Date(new Date(t.end).getTime() + INVITE_KEEP_MS) };
      msg = { title: "Zmiana terminu zatwierdzona", body: "Organizator przeniósł spotkanie na proponowany termin." };
      break;
    }
    case "keep":
      if (r.status !== "change_requested") throw new InviteError("Nie ma prośby o zmianę.");
      patch = { status: r.baseStatus, change: null };
      msg = { title: "Termin bez zmian", body: "Organizator zostawił obecny termin spotkania." };
      break;
    case "reschedule": {
      if (r.status === "declined") throw new InviteError("Ta osoba odmówiła. Zaproś ją ponownie nowym spotkaniem.");
      const t = range(r, input.start, input.end, now);
      await organizerEvent(deps, me, r, { move: t });
      patch = { ...t, status: "pending", baseStatus: "pending", change: null, expireAt: new Date(new Date(t.end).getTime() + INVITE_KEEP_MS) };
      msg = { title: "Nowy termin spotkania", body: "Organizator proponuje nowy termin. Potwierdź albo poproś o inny." };
      break;
    }
    case "cancel":
      await organizerEvent(deps, me, r, { remove: true });
      patch = { status: "cancelled", change: null };
      msg = { title: "Spotkanie odwołane", body: "Organizator odwołał spotkanie." };
      break;
  }

  patch = { ...patch, updatedAt: now };
  await me.stores.invites.update(r.id, patch);
  const peer = await storesOf(deps.hub, r.peerUid);
  if (peer && (await peer.invites.get(r.id))) await peer.invites.update(r.id, patch);
  if (msg) await notify(peer, deps.push, msg.title, msg.body, invitee ? "organizuje" : "zaproszenia");
  log("INFO", "invite.op", { stage: input.op });
  return { ...r, ...patch };
}

/**
 * Wolne terminy organizatora dla zaproszonego (tylko godziny, bez szczegółów kalendarza),
 * w najbliższych dwóch tygodniach, w godzinach 8–18, o długości tego spotkania.
 */
export async function organizerSuggestions(deps: InviteDeps, me: Me, id: string): Promise<TimeRange[]> {
  const r = await me.stores.invites.get(id);
  if (!r || r.role !== "invitee" || r.status === "cancelled" || r.status === "declined") return [];
  const theirs = await storesOf(deps.hub, r.peerUid);
  if (!theirs) return [];
  const minutes = Math.max(15, Math.round((new Date(r.end).getTime() - new Date(r.start).getTime()) / 60_000));
  const ymd = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const tomorrow = new Date(deps.now.getTime() + DAY);
  const ctx = ctxFor({ stores: theirs, data: deps.dataFor(theirs) }, await theirs.accounts.list(), await theirs.settings.get(), "", deps.now);
  const free = await freeSlots(ctx, { from: ymd(tomorrow), to: ymd(new Date(tomorrow.getTime() + (SUGGEST_DAYS - 1) * DAY)), durationMinutes: minutes, dayStart: "08:00", dayEnd: "18:00", maxDays: SUGGEST_DAYS + 1, maxWindows: 500 });
  if ("error" in free) return [];
  return spreadSlots(slotStarts(free.slots, minutes, 2000), MAX_SUGGESTIONS).filter((s) => s.start !== r.start);
}
