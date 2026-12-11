import { randomUUID } from "node:crypto";
import type { Deps as DataDeps } from "../data/preview";
import type { ConversationRecord, Stores } from "../store/types";
import { startOfZonedDay, zonedTime } from "../time";
import { actionView, type ActionView } from "./actions";
import { buildAliases, emptyRefs, eventRef, type Refs } from "./context";
import { isoWarsaw } from "./format";
import { CONVERSATION_TTL_MS, repairHistory, type Message } from "./run";
import { eventsFor, runTool, type ToolContext } from "./tools";

/** Zakładka „Kalendarz” pokazuje dziś i 13 kolejnych dni. */
export const CALENDAR_DAYS = 14;

export type CalendarItem = {
  ref: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location: string | null;
  account: string;
  color: string;
  /** Wystąpienie serii: przy usuwaniu pytamy, czy tylko to, to i następne, czy całą serię. */
  recurring: boolean;
};
export type CalendarTarget = { alias: string; name: string; account: string; color: string; calendarId: string; accountId: string };

export type CalendarEdit =
  | { op: "create"; title: string; date: string; time: string; minutes: number; calendar?: string; location?: string; guests?: string[]; description?: string; replaces?: string }
  | { op: "update"; ref: string; title?: string; date?: string; time?: string; minutes?: number; addGuests?: string[] }
  | { op: "delete"; ref: string; scope?: "one" | "following" | "all" };

export type CalendarResult = {
  conversationId: string;
  events?: CalendarItem[];
  calendars?: CalendarTarget[];
  action: ActionView | null;
  note: string | null;
};

function at(date: string, time: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  return zonedTime(y, m, d, hh, mm);
}

/**
 * Zakładka kalendarza, bez Claude. Lista nadaje wydarzeniom odnośniki w tej samej rozmowie,
 * co asystent, więc „przesuń to o godzinę” trafia w wydarzenie z ekranu. Zmiany idą przez
 * te same narzędzia, co głos: tylko tworzą propozycję, a zapis w Google robi dopiero
 * /api/actions/{id}/confirm (usunięcie: dwa potwierdzenia).
 */
export async function calendarStep(
  deps: { stores: Stores; data: DataDeps },
  p: { sessionHash: string; conversationId?: string | null; now: Date; edit?: CalendarEdit },
): Promise<CalendarResult> {
  const { stores } = deps;
  const now = p.now;
  let conv: ConversationRecord | null = p.conversationId ? await stores.conversations.get(p.conversationId) : null;
  if (conv && (conv.sessionHash !== p.sessionHash || conv.expireAt <= now)) conv = null;
  conv ??= { id: randomUUID(), sessionHash: p.sessionHash, messagesJson: "[]", refsJson: "{}", actionIds: [], createdAt: now, updatedAt: now, expireAt: new Date(now.getTime() + CONVERSATION_TTL_MS) };
  const parsedRefs = JSON.parse(conv.refsJson) as Partial<Refs>;
  const refs: Refs = parsedRefs.items ? (parsedRefs as Refs) : emptyRefs();
  const [accounts, settings] = await Promise.all([stores.accounts.list(), stores.settings.get()]);
  const aliases = buildAliases(accounts);
  const ctx: ToolContext = { stores, data: deps.data, settings, aliases, refs, now, sessionHash: p.sessionHash, conversationId: conv.id, proposed: [], shown: [] };

  let note: string | null = null;
  let historyNote: string | null = null;
  let result: Omit<CalendarResult, "conversationId" | "action" | "note"> = {};

  if (!p.edit) {
    const from = startOfZonedDay(now);
    const to = new Date(from.getTime() + CALENDAR_DAYS * 86400_000 + 3600_000);
    const evs = (await eventsFor(ctx, aliases.accounts.map((a) => a.account), from, startOfZonedDay(to))).filter((e) => !e.ev.declined);
    const byId = new Map(accounts.map((a) => [a.id, a]));
    result = {
      events: evs.map(({ ev, accountId }) => ({
        ref: eventRef(refs, ev, accountId),
        title: ev.title,
        start: ev.start.toISOString(),
        end: ev.end.toISOString(),
        allDay: ev.allDay,
        location: ev.location,
        account: byId.get(accountId)?.label ?? "",
        color: byId.get(accountId)?.color ?? "#4f46e5",
        recurring: ev.recurringEventId !== null,
      })),
      calendars: aliases.calendars
        .filter((c) => byId.get(c.accountId)?.calendars.some((x) => x.id === c.calendarId && x.selected))
        .map((c) => ({ alias: c.alias, name: c.name, account: byId.get(c.accountId)?.label ?? "", color: byId.get(c.accountId)?.color ?? "#4f46e5", calendarId: c.calendarId, accountId: c.accountId })),
    };
  } else {
    const e = p.edit;
    let out;
    if (e.op === "create") {
      if (e.replaces) {
        // Tylko własna, oczekująca propozycja wpisu z tej sesji.
        const old = await stores.actions.get(e.replaces);
        if (old && old.sessionHash === p.sessionHash && old.status === "pending" && old.tool === "create_event") ctx.supersede = old.id;
        else note = "Tej propozycji nie da się już zmienić.";
      }
      out = note
        ? { content: note, isError: true }
        : await runTool(ctx, "create_event", { title: e.title, start: isoWarsaw(at(e.date, e.time)), durationMinutes: e.minutes, calendar: e.calendar, location: e.location || undefined, guests: e.guests, description: e.description || undefined });
    } else if (e.op === "update") {
      const cur = refs.items[e.ref];
      const input: Record<string, unknown> = { ref: e.ref, title: e.title };
      if (cur?.kind === "event" && (e.date || e.time)) {
        // Brak daty albo godziny: zostaje ta z wydarzenia.
        const curStart = new Date(cur.start);
        const date = e.date ?? isoWarsaw(curStart).slice(0, 10);
        const time = e.time ?? isoWarsaw(curStart).slice(11, 16);
        input.start = isoWarsaw(at(date, time));
      }
      if (e.minutes) input.durationMinutes = e.minutes;
      if (e.addGuests?.length) input.addGuests = e.addGuests;
      out = await runTool(ctx, "update_event", input);
    } else {
      out = await runTool(ctx, "delete_event", { ref: e.ref, scope: e.scope });
      if (!out.isError && ctx.proposed.length === 0) note = "To wydarzenie cykliczne: wybierz, co usunąć.";
    }
    if (out.isError) note = out.content.replace(/ Dopytaj o właściwą (datę|godzinę)\./, "").replace(/ Najpierw użyj list_events\./, " Odśwież kalendarz.");
  }

  const rec = ctx.proposed[0] ? await stores.actions.get(ctx.proposed[0]) : null;
  const action = rec ? actionView(rec, now) : null;
  if (action) historyNote = `[Na ekranie kalendarza zaproponowałem: ${action.summary}.]`;

  const messages = JSON.parse(conv.messagesJson) as Message[];
  if (historyNote) messages.push({ role: "user", content: historyNote }, { role: "assistant", content: [{ type: "text", text: "Dobrze." }] });
  conv.messagesJson = JSON.stringify(repairHistory(messages).slice(-40));
  conv.refsJson = JSON.stringify(refs);
  conv.actionIds = [...conv.actionIds, ...ctx.proposed].slice(-20);
  conv.updatedAt = now;
  await stores.conversations.put(conv);

  return { conversationId: conv.id, ...result, action, note };
}
