import type { Deps as DataDeps } from "./data/preview";
import { buildAliases } from "./commands/context";
import { eventsFor, type ToolContext } from "./commands/tools";
import type { Stores } from "./store/types";
import { startOfZonedDay } from "./time";
import { count, joinPl, numberWords, spokenTimeAt } from "./speak-pl";

/** Wydarzenie na ekranie jazdy: tylko to, co potrzebne do szybkiego spojrzenia. */
export type TodayItem = { title: string; start: string; end: string; allDay: boolean; account: string; color: string; now: boolean };

/**
 * Reszta dzisiejszego dnia: wydarzenia, które jeszcze się nie skończyły (trwające też),
 * ze wszystkich zaznaczonych kalendarzy, bez odrzuconych zaproszeń.
 */
export async function todayItems(deps: { stores: Stores; data: DataDeps }, now: Date): Promise<TodayItem[]> {
  const [accounts, settings] = await Promise.all([deps.stores.accounts.list(), deps.stores.settings.get()]);
  const aliases = buildAliases(accounts);
  const ctx = { stores: deps.stores, data: deps.data, settings, aliases, now } as unknown as ToolContext;
  const from = startOfZonedDay(now);
  const to = startOfZonedDay(new Date(from.getTime() + 26 * 3600_000));
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const evs = await eventsFor(ctx, aliases.accounts.map((a) => a.account), from, to);
  return evs
    .filter(({ ev }) => !ev.declined && ev.end > now && ev.start < to)
    .map(({ ev, accountId }) => ({
      title: ev.title,
      start: ev.start.toISOString(),
      end: ev.end.toISOString(),
      allDay: ev.allDay,
      account: byId.get(accountId)?.label ?? "",
      color: byId.get(accountId)?.color ?? "#4f46e5",
      now: !ev.allDay && ev.start <= now,
    }));
}


/** Zdanie do przeczytania na głos: „Do końca dnia masz jeszcze dwie rzeczy: o czternastej spotkanie z Anną i o siedemnastej dentysta.” */
export function speakToday(items: TodayItem[]): string {
  if (!items.length) return "Na dziś nic więcej w kalendarzu.";
  const parts = items.slice(0, 8).map((i) => {
    if (i.allDay) return `cały dzień ${i.title}`;
    if (i.now) return `teraz ${i.title} do ${spokenTimeAt(new Date(i.end))}`;
    return `o ${spokenTimeAt(new Date(i.start))} ${i.title}`;
  });
  const more = items.length > 8 ? ` i jeszcze ${numberWords(items.length - 8, "f")}` : "";
  return `Do końca dnia masz jeszcze ${count(items.length, "jedną rzecz", "rzeczy", "rzeczy", "f")}: ${joinPl(parts)}${more}.`;
}
