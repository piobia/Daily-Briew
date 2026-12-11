import type { BriefRecord, MailRef } from "../brief/types";
import type { CalEvent } from "../google/calendar";
import { parseFrom } from "../google/gmail";
import { isExcluded } from "../data/filters";
import type { AccountRecord, Settings } from "../store/types";
import { dayTable, isoWarsaw, plRange, shortRange } from "./format";

/** Odnośniki trzymane po stronie serwera: model widzi tylko krótkie e1, m1. */
export type EventRef = {
  kind: "event";
  accountId: string;
  calendarId: string;
  eventId: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
};
export type MailRefC = { kind: "mail"; accountId: string; threadId: string; subject: string; from: string };
export type Refs = {
  items: Record<string, EventRef | MailRefC>;
  nextEvent: number;
  /** Przegląd maili: wątki już pokazane w tej rozmowie („idKonta:idWątku”). */
  reviewed?: string[];
  /** Konto ostatnio użyte w tej rozmowie: domyślne dla nowych wydarzeń. */
  lastAccountId?: string;
  /** Notatki pokazane modelowi: n1 → id notatki. */
  notes?: Record<string, string>;
  nextNote?: number;
};

/** Nadaje notatce odnośnik n1, n2… (ta sama notatka dostaje ten sam odnośnik). */
export function noteRef(refs: Refs, noteId: string): string {
  refs.notes ??= {};
  for (const [k, v] of Object.entries(refs.notes)) if (v === noteId) return k;
  refs.nextNote ??= 1;
  const key = `n${refs.nextNote++}`;
  refs.notes[key] = noteId;
  return key;
}

export function emptyRefs(): Refs {
  return { items: {}, nextEvent: 1 };
}

/** Nadaje wydarzeniu odnośnik e1, e2… (to samo wydarzenie dostaje ten sam odnośnik). */
export function eventRef(refs: Refs, ev: CalEvent, accountId: string): string {
  for (const [k, v] of Object.entries(refs.items)) {
    if (v.kind === "event" && v.eventId === ev.id && v.calendarId === ev.calendarId && v.accountId === accountId) return k;
  }
  const key = `e${refs.nextEvent++}`;
  refs.items[key] = {
    kind: "event",
    accountId,
    calendarId: ev.calendarId,
    eventId: ev.id,
    title: ev.title,
    start: ev.start.toISOString(),
    end: ev.end.toISOString(),
    allDay: ev.allDay,
  };
  return key;
}

/** Nadaje mailowi odnośnik m… (ten sam wątek dostaje ten sam odnośnik). Numery od 100, żeby nie zderzyć się z briefem. */
export function mailRef(refs: Refs, m: Omit<MailRefC, "kind">): string {
  let max = 99;
  for (const [k, v] of Object.entries(refs.items)) {
    if (v.kind === "mail" && v.threadId === m.threadId && v.accountId === m.accountId) return k;
    if (k.startsWith("m")) max = Math.max(max, Number(k.slice(1)) || 0);
  }
  const key = `m${max + 1}`;
  refs.items[key] = { kind: "mail", ...m };
  return key;
}

/** Skróty kont (a1, a2) i kalendarzy (k1, k2…), liczone za każdym razem z listy kont. */
export type Aliases = {
  accounts: { alias: string; account: AccountRecord }[];
  calendars: { alias: string; accountId: string; calendarId: string; name: string; primary: boolean }[];
};

export function buildAliases(accounts: AccountRecord[]): Aliases {
  const sorted = [...accounts].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const calendars: Aliases["calendars"] = [];
  let k = 1;
  for (const a of sorted) for (const c of a.calendars) calendars.push({ alias: `k${k++}`, accountId: a.id, calendarId: c.id, name: c.name, primary: c.primary });
  return { accounts: sorted.map((account, i) => ({ alias: `a${i + 1}`, account })), calendars };
}

export function accountAlias(al: Aliases, accountId: string): string {
  return al.accounts.find((a) => a.account.id === accountId)?.alias ?? "?";
}

/** Odnośniki maili z ostatniego briefu (najwyżej dobę), bez maili wykluczonych od tamtej pory. */
export function mailRefsFromBrief(brief: BriefRecord | null, settings: Settings, now: Date): Record<string, MailRefC> {
  if (!brief || now.getTime() - brief.createdAt.getTime() > 24 * 3600_000) return {};
  const out: Record<string, MailRefC> = {};
  for (const [ref, m] of Object.entries(brief.refs ?? {}) as [string, MailRef][]) {
    const sender = parseFrom(m.from);
    if (isExcluded({ id: "", threadId: m.threadId, from: sender, subject: m.subject, date: now, snippet: null, labelIds: [] }, settings.exclusions, new Map())) continue;
    out[ref] = { kind: "mail", accountId: m.accountId, threadId: m.threadId, subject: m.subject, from: m.from };
  }
  return out;
}

/** Kontekst rozmowy (część promptu systemowego zmienna w czasie). */
export function contextText(p: {
  now: Date;
  aliases: Aliases;
  refs: Refs;
  brief: BriefRecord | null;
  upcoming: { ref: string; ev: CalEvent; accountId: string }[];
}): string {
  const { now, aliases, refs } = p;
  const lines: string[] = [];
  lines.push(`Teraz: ${isoWarsaw(now)} (Europe/Warsaw).`);
  lines.push("", "Najbliższe 14 dni (używaj tych dat, nie licz dni tygodnia sam):", ...dayTable(now).map((d) => `- ${d}`));
  lines.push("", "Konta:");
  for (const { alias, account } of aliases.accounts) lines.push(`- ${alias}: „${account.label}”`);
  lines.push("", "Kalendarze:");
  for (const c of aliases.calendars) lines.push(`- ${c.alias}: ${c.name}${c.primary ? " (główny)" : ""}, konto ${accountAlias(aliases, c.accountId)}`);
  if (p.upcoming.length) {
    lines.push("", "Wydarzenia od dziś do pojutrza:");
    for (const u of p.upcoming) lines.push(`- ${u.ref}: ${shortRange(u.ev.start, u.ev.end, u.ev.allDay)} „${u.ev.title}”${u.ev.recurringEventId ? " (cykliczne)" : ""} [${accountAlias(aliases, u.accountId)}]`);
  } else {
    lines.push("", "Od dziś do pojutrza nie ma wydarzeń w wybranych kalendarzach.");
  }
  const mails = Object.entries(refs.items).filter(([, v]) => v.kind === "mail") as [string, MailRefC][];
  if (mails.length) {
    lines.push("", "Maile z briefu i przeglądu (tylko temat i nadawca):");
    for (const [ref, m] of mails) lines.push(`- ${ref}: od ${m.from}, temat „${m.subject}” [${accountAlias(aliases, m.accountId)}]`);
  }
  if (p.brief?.content?.headline) lines.push("", `Nagłówek ostatniego briefu: ${p.brief.content.headline}`);
  return lines.join("\n");
}

/** Linijka dla asystenta: które wydarzenie użytkownik ma otwarte na ekranie. */
export function focusLine(refs: Refs, ref: string | null | undefined): string {
  const v = ref ? refs.items[ref] : undefined;
  if (!v || v.kind !== "event") return "";
  return `[Na ekranie mam otwarte wydarzenie ${ref}: „${v.title}”, ${plRange(new Date(v.start), new Date(v.end), v.allDay)}. Słowa „to”, „ono”, „to spotkanie” dotyczą tego wydarzenia.]\n`;
}
