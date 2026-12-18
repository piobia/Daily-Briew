import type { GlobalStores, UsageKind, UsageRecord } from "./store/types";
import { emptyUsage } from "./store/types";
import { OWNER_ID } from "./users";

/**
 * Dzienne limity dla kont innych niż właściciel (decyzja Piotra 2026-12-10, Q10):
 * 3 briefy, 15 minut nagrań, 50 pytań do asystenta. Właściciel bez limitów.
 * Dzień liczony po czasie polskim; liczniki znikają same po 30 dniach (TTL).
 */
export const DAILY_LIMITS: UsageRecord = { briefs: 3, audioSeconds: 15 * 60, questions: 50 };
const KEEP_MS = 30 * 86_400_000;

/** Ile sekund mówi lektor: ok. 15 znaków na sekundę (900 na minutę) po polsku. */
export const audioSecondsFor = (chars: number) => Math.max(1, Math.ceil(chars / 15));

export function usageDay(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export type Quota = {
  /** Czy zostało jeszcze cokolwiek z dziennego limitu (bez doliczania). */
  check(kind: UsageKind): Promise<boolean>;
  /** Dolicza zużycie; false = limit był już wyczerpany (wtedy niczego nie dolicza). */
  take(kind: UsageKind, amount: number): Promise<boolean>;
};

const unlimited: Quota = { check: async () => true, take: async () => true };

/** Limity jednego użytkownika. uid pusty (stare testy, właściciel) = bez limitów. */
export function quotaFor(global: Pick<GlobalStores, "usage">, uid: string | null | undefined, now: () => Date = () => new Date()): Quota {
  if (!uid || uid === OWNER_ID) return unlimited;
  return {
    async check(kind) {
      const u = await global.usage.get(uid, usageDay(now()));
      return u[kind] < DAILY_LIMITS[kind];
    },
    async take(kind, amount) {
      const at = now();
      const day = usageDay(at);
      const u = await global.usage.get(uid, day);
      if (u[kind] >= DAILY_LIMITS[kind]) return false;
      await global.usage.add(uid, day, kind, amount, new Date(at.getTime() + KEEP_MS));
      return true;
    },
  };
}

export async function usageToday(global: Pick<GlobalStores, "usage">, uid: string, now = new Date()): Promise<UsageRecord> {
  return uid === OWNER_ID ? emptyUsage() : global.usage.get(uid, usageDay(now));
}

export const LIMIT_MESSAGE = "Na dziś dzienny limit jest wyczerpany. Wróci jutro.";
