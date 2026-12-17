import { createHash, randomBytes, randomUUID } from "node:crypto";
import { SCOPE } from "../accounts/connect";
import { MAX_AGENDA_TEXT } from "./agenda";
import { buildAliases, emptyRefs } from "../commands/context";
import { plRange } from "../commands/format";
import { ACTION_TTL_MS, freeSlots, ownAccountIds, type ToolContext } from "../commands/tools";
import type { Deps as DataDeps } from "../data/preview";
import type { AccountRecord, AgendaFile, MeetingRecord, PendingActionRecord, Stores, TimeRange } from "../store/types";

/** Link do odpowiedzi jest ważny 14 dni. */
export const MEETING_TTL_MS = 14 * 86400_000;
/** Najwyżej tyle proponowanych początków spotkania. */
export const MAX_OFFERED = 1000;
/** Najdłuższy okres, z którego proponujemy terminy (link działa do jego końca). */
export const MAX_PERIOD_DAYS = 366;
const STEP_MS = 30 * 60_000;
export const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i;

export const tokenHash = (token: string) => createHash("sha256").update(`meeting:${token}`).digest("hex");

/** Początki spotkań co 30 minut w wolnych oknach, tak żeby całe spotkanie się mieściło. */
export function slotStarts(windows: { start: Date; end: Date }[], minutes: number, max = MAX_OFFERED): TimeRange[] {
  const out: TimeRange[] = [];
  const len = minutes * 60_000;
  for (const w of windows) {
    let t = Math.ceil(w.start.getTime() / STEP_MS) * STEP_MS;
    for (; t + len <= w.end.getTime() && out.length < max; t += STEP_MS) out.push({ start: new Date(t).toISOString(), end: new Date(t + len).toISOString() });
    if (out.length >= max) break;
  }
  return out;
}

const dayKey = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw" }).format(new Date(iso));

/**
 * Propozycje rozłożone na wszystkie dni: każdy dzień dostaje po równo (najwcześniejsze godziny),
 * a resztę limitu wypełniają kolejne terminy po kolei. Bez tego 60 terminów zajęłyby pierwsze dni.
 */
export function spreadSlots(all: TimeRange[], max = MAX_OFFERED): TimeRange[] {
  if (all.length <= max) return all;
  const byDay = new Map<string, TimeRange[]>();
  for (const s of all) byDay.set(dayKey(s.start), [...(byDay.get(dayKey(s.start)) ?? []), s]);
  const per = Math.max(1, Math.floor(max / byDay.size));
  const chosen = new Set<TimeRange>();
  for (const list of byDay.values()) for (const s of list.slice(0, per)) if (chosen.size < max) chosen.add(s);
  for (const s of all) if (chosen.size < max) chosen.add(s);
  return all.filter((s) => chosen.has(s));
}

export function ctxFor(deps: { stores: Stores; data: DataDeps }, accounts: AccountRecord[], settings: ToolContext["settings"], sessionHash: string, now: Date): ToolContext {
  return { stores: deps.stores, data: deps.data, settings, aliases: buildAliases(accounts), refs: emptyRefs(), now, sessionHash, conversationId: "", proposed: [] };
}

/** Moje konto do wysyłki: z uprawnieniem do wysyłki, inaczej pierwsze (wtedy wykonanie poprosi o ponowne podłączenie). */
function senderAccount(ctx: ToolContext): AccountRecord | null {
  const own = ownAccountIds(ctx);
  const mine = ctx.aliases.accounts.map((a) => a.account).filter((a) => own.has(a.id));
  return mine.find((a) => a.grantedScopes.includes(SCOPE.gmailSend)) ?? mine[0] ?? null;
}

export const MAIL_FOOTER = "Wiadomość wysłana z aplikacji DailyBrief.";
export const MAX_SIGNATURE = 500;

/** Stopka z ustawień: bez znaków sterujących, najwyżej 10 linii. */
export function cleanSignature(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
    .split("\n")
    .map((l) => l.trimEnd())
    .slice(0, 10)
    .join("\n")
    .trim()
    .slice(0, MAX_SIGNATURE);
}

/** Zakończenie maila: moja stopka z ustawień albo „Pozdrawiam, adres”, potem informacja o aplikacji. */
export function signOff(from: string, signature?: string | null, greeting = "Pozdrawiam,"): string[] {
  const sig = signature?.trim();
  return ["", ...(sig ? sig.split("\n") : [greeting, from]), "", MAIL_FOOTER];
}

/** Akapit z agendą do maili (opis i/lub nazwa załącznika). */
function agendaLines(agenda?: string | null, fileName?: string | null): string[] {
  const out: string[] = [];
  if (agenda) out.push("", "Agenda:", agenda);
  if (fileName) out.push("", `W załączniku: ${fileName}`);
  return out;
}

export function inviteText(p: { from: string; title: string; minutes: number; link: string; reschedule?: boolean; until?: Date; agenda?: string | null; fileName?: string | null; signature?: string | null }) {
  const until = p.until ? `do ${p.until.toLocaleDateString("pl-PL", { timeZone: "Europe/Warsaw", day: "numeric", month: "long" })}` : "14 dni";
  return {
    subject: p.reschedule ? `Prośba o nowy termin spotkania: ${p.title}` : `Prośba o termin spotkania: ${p.title}`,
    body: [
      "Dzień dobry,",
      "",
      p.reschedule
        ? `${p.from} musi przełożyć spotkanie „${p.title}” i prosi o wybranie nowego terminu (${p.minutes} min). Przepraszam za zmianę.`
        : `${p.from} prosi o wybranie dogodnego terminu spotkania „${p.title}” (${p.minutes} min).`,
      ...agendaLines(p.agenda, p.fileName),
      "",
      "Zaznacz godziny, które Ci pasują:",
      p.link,
      "",
      `Link jest ważny ${until}. Widać w nim tylko wolne godziny, bez szczegółów kalendarza. Nie trzeba się logować.`,
      ...(p.signature?.trim() ? signOff(p.from, p.signature) : ["", MAIL_FOOTER]),
    ].join("\n"),
  };
}

/** Opis agendy: bez znaków sterujących, z limitem; pusty = brak. */
export function cleanAgenda(raw: string | null | undefined): string | null {
  const v = (raw ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_AGENDA_TEXT);
  return v || null;
}

export function confirmText(p: { from: string; title: string; when: string; signature?: string | null }) {
  return {
    subject: `Potwierdzenie spotkania: ${p.title}`,
    body: ["Dzień dobry,", "", `potwierdzam spotkanie „${p.title}”: ${p.when}.`, ...signOff(p.from, p.signature, "Do zobaczenia,")].join("\n"),
  };
}

export type CreateMeetingInput = {
  email: string;
  title: string;
  minutes: number;
  from: string;
  to: string;
  dayStart: string;
  dayEnd: string;
  /** Tylko te dni z okresu (RRRR-MM-DD); brak = wszystkie. */
  onlyDays?: string[];
  rescheduleOf?: string | null;
  /** Opis / agenda dla drugiej osoby. */
  agenda?: string | null;
  /** Wcześniej przesłany plik agendy (sprawdzony przez checkAgendaFile). */
  attachment?: AgendaFile | null;
};

/**
 * Prośba o termin: liczy moje wolne okna, zapisuje prośbę (szkic) i tworzy oczekującą akcję wysyłki.
 * Mail wychodzi dopiero po potwierdzeniu na ekranie. Zwraca id akcji albo komunikat.
 */
export async function createMeetingRequest(
  deps: { stores: Stores; data: DataDeps },
  p: CreateMeetingInput & { sessionHash: string; conversationId: string; now: Date; appOrigin: string; ctx?: ToolContext },
): Promise<{ actionId: string; meetingId: string } | { error: string }> {
  const email = p.email.trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return { error: "To nie wygląda na adres e-mail." };
  const ctx = p.ctx ?? ctxFor(deps, await deps.stores.accounts.list(), await deps.stores.settings.get(), p.sessionHash, p.now);
  const sender = senderAccount(ctx);
  if (!sender) return { error: "Nie ma podłączonego konta, z którego można wysłać zaproszenie." };
  if (!sender.grantedScopes.includes(SCOPE.gmailSend))
    return { error: "Żeby aplikacja mogła wysłać zaproszenie, w Ustawienia → Konta przy „wysyłka zaproszeń na spotkanie” dotknij „Włącz”." };
  const onlyDays = p.onlyDays?.filter((d) => d >= p.from && d <= p.to);
  if (p.onlyDays?.length && !onlyDays?.length) return { error: "Wybrane dni są poza okresem." };
  const free = await freeSlots(ctx, { from: p.from, to: p.to, durationMinutes: p.minutes, dayStart: p.dayStart, dayEnd: p.dayEnd, onlyDays, maxDays: MAX_PERIOD_DAYS, maxWindows: 5000 });
  if ("error" in free) return { error: free.error };
  const offered = spreadSlots(slotStarts(free.slots, p.minutes, 20000));
  if (!offered.length) return { error: onlyDays?.length ? "W wybranych dniach nie masz wolnego okna o tej długości." : "W tym zakresie nie masz wolnego okna o tej długości." };
  // Link działa co najmniej 14 dni, a przy dłuższym okresie do końca ostatniego proponowanego terminu.
  const expireAt = new Date(Math.max(p.now.getTime() + MEETING_TTL_MS, new Date(offered[offered.length - 1].end).getTime() + 86400_000));

  const token = randomBytes(24).toString("base64url");
  const meeting: MeetingRecord = {
    id: tokenHash(token),
    accountId: sender.id,
    inviteeEmail: email,
    title: p.title.trim() || "Spotkanie",
    minutes: p.minutes,
    offered,
    picked: [],
    inviteeNote: null,
    status: "draft",
    booked: null,
    rescheduleOf: p.rescheduleOf ?? null,
    agenda: cleanAgenda(p.agenda),
    attachment: p.attachment ?? null,
    createdAt: p.now,
    updatedAt: p.now,
    expireAt,
  };
  await deps.stores.meetings.put(meeting);
  const text = inviteText({ from: sender.email, title: meeting.title, minutes: meeting.minutes, link: `${p.appOrigin}/spotkanie/${token}`, reschedule: !!p.rescheduleOf, until: expireAt, agenda: meeting.agenda, fileName: meeting.attachment?.name, signature: ctx.settings.mailSignature });
  const first = new Date(offered[0].start);
  const last = new Date(offered[offered.length - 1].start);
  const action: PendingActionRecord = {
    id: randomUUID(),
    tool: "send_meeting_request",
    accountId: sender.id,
    args: { meetingId: meeting.id, to: email, subject: text.subject, body: text.body },
    summary: `Wysłać do ${email} prośbę o ${p.rescheduleOf ? "nowy termin" : "termin"} „${meeting.title}” (${p.minutes} min): ${offered.length} propozycji od ${plRange(first, first).split(",").slice(0, 2).join(",")} do ${plRange(last, last).split(",").slice(0, 2).join(",")}, z konta ${sender.email}${meeting.attachment ? `, z załącznikiem ${meeting.attachment.name}` : ""}`,
    warning: "Mail wyjdzie z Twojej skrzynki. Druga osoba zobaczy tylko Twoje wolne godziny.",
    destructive: false,
    confirmationsNeeded: 1,
    confirmationsGiven: 0,
    status: "pending",
    sessionHash: p.sessionHash,
    conversationId: p.conversationId,
    result: null,
    createdAt: p.now,
    expireAt: new Date(p.now.getTime() + ACTION_TTL_MS),
  };
  await deps.stores.actions.create(action);
  return { actionId: action.id, meetingId: meeting.id };
}

/** Wybór terminu z odpowiedzi: wpis w moim kalendarzu i mail z potwierdzeniem, po potwierdzeniu na ekranie. */
export async function proposeBooking(
  stores: Stores,
  p: { meetingId: string; start: string; sessionHash: string; now: Date },
): Promise<{ actionId: string } | { error: string }> {
  const m = await stores.meetings.get(p.meetingId);
  if (!m || m.expireAt <= p.now) return { error: "Tej prośby już nie ma." };
  if (m.status === "booked") return { error: "Ten termin jest już umówiony." };
  const slot = (m.picked.length ? m.picked : m.offered).find((s) => s.start === p.start);
  if (!slot) return { error: "Ten termin nie był proponowany." };
  const account = await stores.accounts.get(m.accountId);
  if (!account) return { error: "Konto tej prośby nie jest już podłączone." };
  const cal = account.calendars.find((c) => c.primary) ?? account.calendars[0];
  if (!cal) return { error: `Konto „${account.label}” nie ma kalendarza.` };
  const when = plRange(new Date(slot.start), new Date(slot.end));
  const text = confirmText({ from: account.email, title: m.title, when, signature: (await stores.settings.get()).mailSignature });
  const old = m.rescheduleOf ? await stores.meetings.get(m.rescheduleOf) : null;
  const moved = old?.status === "booked" && old.booked ? ` Stary wpis (${plRange(new Date(old.booked.start), new Date(old.booked.end))}) zniknie z kalendarza.` : "";
  const action: PendingActionRecord = {
    id: randomUUID(),
    tool: "book_meeting",
    accountId: account.id,
    args: {
      meetingId: m.id,
      calendarId: cal.id,
      title: `${m.title} (${m.inviteeEmail})`,
      start: slot.start,
      end: slot.end,
      description: [m.agenda, m.attachment ? `Agenda w załączniku maila z prośbą: ${m.attachment.name}` : null].filter(Boolean).join("\n\n") || null,
      to: m.inviteeEmail,
      subject: text.subject,
      body: text.body,
    },
    summary: `Umówić „${m.title}” z ${m.inviteeEmail}: ${when}. Wpis w kalendarzu ${cal.name}, zaproszenie Google i mail z potwierdzeniem do tej osoby.${moved}`,
    warning: null,
    destructive: false,
    confirmationsNeeded: 1,
    confirmationsGiven: 0,
    status: "pending",
    sessionHash: p.sessionHash,
    conversationId: "",
    result: null,
    createdAt: p.now,
    expireAt: new Date(p.now.getTime() + ACTION_TTL_MS),
  };
  await stores.actions.create(action);
  return { actionId: action.id };
}

/** Widok dla drugiej osoby: tylko to, co potrzebne do zaznaczenia godzin. */
export type PublicMeeting = {
  from: string;
  title: string;
  minutes: number;
  offered: TimeRange[];
  picked: TimeRange[];
  status: MeetingRecord["status"];
  agenda: string | null;
  file: { name: string; size: number } | null;
  /** Umówiony termin (przyszły) i czy czeka prośba o jego zmianę. */
  booked: TimeRange | null;
  change: TimeRange | null;
};

export async function publicMeeting(stores: Stores, token: string, now: Date): Promise<PublicMeeting | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const m = await stores.meetings.get(tokenHash(token));
  if (!m || m.expireAt <= now || m.status === "draft" || m.status === "cancelled") return null;
  const account = await stores.accounts.get(m.accountId);
  return { from: account?.email ?? "Organizator", title: m.title, minutes: m.minutes, offered: m.offered.filter((s) => new Date(s.start) > now), picked: m.picked, status: m.status, agenda: m.agenda ?? null, file: m.attachment ? { name: m.attachment.name, size: m.attachment.size } : null, booked: m.status === "booked" && m.booked && new Date(m.booked.start) > now ? m.booked : null, change: m.change ? { start: m.change.start, end: m.change.end } : null };
}

/** Odpowiedź drugiej osoby: tylko terminy z listy propozycji. Zwraca rekord, gdy zapisano. */
export async function answerMeeting(stores: Stores, p: { token: string; picked: string[]; note: string | null; now: Date }): Promise<MeetingRecord | null> {
  const view = await publicMeeting(stores, p.token, p.now);
  if (!view || view.status === "booked") return null;
  const id = tokenHash(p.token);
  const m = (await stores.meetings.get(id))!;
  const chosen = m.offered.filter((s) => p.picked.includes(s.start));
  if (!chosen.length) return null;
  const patch = { picked: chosen, inviteeNote: p.note?.trim().slice(0, 300) || null, status: "answered" as const, updatedAt: p.now };
  await stores.meetings.update(id, patch);
  return { ...m, ...patch };
}

/**
 * Osoba z linku prosi o inny termin już umówionego spotkania: tylko z listy propozycji organizatora.
 * Termin zmienia wyłącznie organizator (Zatwierdź zmianę / Zostaw obecny termin).
 */
export async function requestMeetingChange(stores: Stores, p: { token: string; start: string; note: string | null; now: Date }): Promise<MeetingRecord | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(p.token)) return null;
  const m = await stores.meetings.get(tokenHash(p.token));
  if (!m || m.expireAt <= p.now || m.status !== "booked" || !m.booked || new Date(m.booked.start) <= p.now) return null;
  const slot = m.offered.find((s) => s.start === p.start && new Date(s.start) > p.now && s.start !== m.booked!.start);
  if (!slot) return null;
  const change = { start: slot.start, end: slot.end, note: p.note?.trim().slice(0, 300) || null, at: p.now };
  await stores.meetings.update(m.id, { change, updatedAt: p.now });
  return { ...m, change };
}
