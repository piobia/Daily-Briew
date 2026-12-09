import type { CalEvent } from "../google/calendar";

export type AccountEvent = CalEvent & { accountIds: string[] };

/**
 * Scala wydarzenia z wielu kont i kalendarzy. To samo spotkanie zaproszone na
 * oba konta (ten sam iCalUID i początek) pojawia się raz, z listą kont.
 */
export function mergeEvents(groups: { accountId: string; events: CalEvent[] }[]): AccountEvent[] {
  const byKey = new Map<string, AccountEvent>();
  for (const g of groups) {
    for (const e of g.events) {
      const key = `${e.iCalUID}|${e.start.getTime()}`;
      const existing = byKey.get(key);
      if (existing) {
        if (!existing.accountIds.includes(g.accountId)) existing.accountIds.push(g.accountId);
        // Jeśli na jednym koncie zaproszenie jest przyjęte, nie traktujemy go jako odrzuconego.
        existing.declined = existing.declined && e.declined;
      } else {
        byKey.set(key, { ...e, accountIds: [g.accountId] });
      }
    }
  }
  return [...byKey.values()].sort((a, b) => a.start.getTime() - b.start.getTime() || a.end.getTime() - b.end.getTime());
}

/** Wydarzenia, które naprawdę zajmują czas: z godziną, nieodrzucone, nie „dostępny”. */
export function busyEvents<T extends CalEvent>(events: T[]): T[] {
  return events.filter((e) => !e.allDay && !e.declined && !e.transparent && e.end > e.start);
}

export type Conflict = { a: AccountEvent; b: AccountEvent };
export type ShortGap = { before: AccountEvent; after: AccountEvent; minutes: number };

/** Każda para nakładających się wydarzeń (także z różnych kont). */
export function findConflicts(events: AccountEvent[]): Conflict[] {
  const busy = busyEvents(events);
  const out: Conflict[] = [];
  for (let i = 0; i < busy.length; i++) {
    for (let j = i + 1; j < busy.length && busy[j].start < busy[i].end; j++) {
      out.push({ a: busy[i], b: busy[j] });
    }
  }
  return out;
}

/** Przerwy krótsze niż próg między kolejnymi zajętymi blokami (zero minut to też „brak przerwy”). */
export function findShortGaps(events: AccountEvent[], thresholdMinutes: number): ShortGap[] {
  const busy = busyEvents(events);
  const out: ShortGap[] = [];
  let blockEnd: AccountEvent | null = null;
  for (const e of busy) {
    if (blockEnd && e.start >= blockEnd.end) {
      const minutes = Math.round((e.start.getTime() - blockEnd.end.getTime()) / 60_000);
      if (minutes < thresholdMinutes) out.push({ before: blockEnd, after: e, minutes });
    }
    if (!blockEnd || e.end > blockEnd.end) blockEnd = e;
  }
  return out;
}
