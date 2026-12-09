import { TZ, tzOffsetMinutes, zonedDate } from "../time";
import type { SlotRecord } from "../store/types";

/** Okno startu: od 10 minut przed godziną slotu do 30 minut po niej. */
export const BEFORE_MS = 10 * 60_000;
export const AFTER_MS = 30 * 60_000;

function localHM(at: Date, tz = TZ): { h: number; m: number } {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  return { h: Number(parts.find((p) => p.type === "hour")?.value), m: Number(parts.find((p) => p.type === "minute")?.value) };
}

/**
 * Chwila slotu w danym dniu lokalnym. Wiosną godzina z luki (2:00–2:59) przesuwa
 * się o godzinę (2:30 → 3:30). Jesienią z dwóch wystąpień tej samej godziny
 * bierzemy pierwsze.
 */
export function slotInstant(y: number, mo: number, d: number, hh: number, mm: number, tz = TZ): Date {
  const guess = Date.UTC(y, mo - 1, d, hh, mm);
  // Możliwe przesunięcia strefy w okolicy tej chwili (np. +60 i +120 dla Warszawy).
  const offsets = new Set([tzOffsetMinutes(new Date(guess - 3 * 3600_000), tz), tzOffsetMinutes(new Date(guess + 3 * 3600_000), tz)]);
  const matches = [...offsets]
    .map((off) => new Date(guess - off * 60_000))
    .filter((t) => {
      const l = localHM(t, tz);
      const ld = zonedDate(t, tz);
      return l.h === hh && l.m === mm && ld.d === d && ld.m === mo && ld.y === y;
    })
    .sort((a, b) => a.getTime() - b.getTime());
  if (matches.length) return matches[0];
  // Luka wiosenna: ta godzina nie istnieje, więc slot przesuwa się o godzinę.
  return slotInstant(y, mo, d, hh + 1, mm, tz);
}

/** Dzień tygodnia daty kalendarzowej: 1 = poniedziałek … 7 = niedziela. */
export function isoWeekday(y: number, mo: number, d: number): number {
  const w = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
  return w === 0 ? 7 : w;
}

const pad = (n: number) => String(n).padStart(2, "0");

export type DueSlot = { slot: SlotRecord; runId: string; at: Date; date: string };

/**
 * Sloty, które powinny teraz wystartować. Sprawdzamy wczoraj, dziś i jutro
 * (lokalnie), bo okno może przechodzić przez północ.
 */
export function dueSlots(slots: SlotRecord[], now: Date, tz = TZ): DueSlot[] {
  const out: DueSlot[] = [];
  const today = zonedDate(now, tz);
  for (const slot of slots) {
    if (!slot.enabled) continue;
    const m = slot.time.match(/^(\d{2}):(\d{2})$/);
    if (!m) continue;
    for (const shift of [-1, 0, 1]) {
      const day = new Date(Date.UTC(today.y, today.m - 1, today.d + shift));
      const [y, mo, d] = [day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate()];
      if (!slot.days.includes(isoWeekday(y, mo, d))) continue;
      const at = slotInstant(y, mo, d, Number(m[1]), Number(m[2]), tz);
      if (now.getTime() >= at.getTime() - BEFORE_MS && now.getTime() <= at.getTime() + AFTER_MS) {
        const date = `${y}-${pad(mo)}-${pad(d)}`;
        out.push({ slot, runId: `${slot.id}_${date}`, at, date });
      }
    }
  }
  return out;
}
