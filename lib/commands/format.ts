import { TZ, zonedDate } from "../time";

const dayFmt = new Intl.DateTimeFormat("pl-PL", { timeZone: TZ, weekday: "long", day: "numeric", month: "long" });
const timeFmt = new Intl.DateTimeFormat("pl-PL", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const shortFmt = new Intl.DateTimeFormat("pl-PL", { timeZone: TZ, weekday: "short", day: "2-digit", month: "2-digit" });

/** „czwartek, 10 grudnia” */
export function plDay(at: Date): string {
  return dayFmt.format(at);
}

/** „15:00” */
export function plTime(at: Date): string {
  return timeFmt.format(at);
}

/** „czwartek, 10 grudnia, 15:00–16:00” (koniec innego dnia: pełna data końca). */
export function plRange(start: Date, end: Date, allDay = false): string {
  if (allDay) return `${plDay(start)}, cały dzień`;
  const sd = zonedDate(start);
  const ed = zonedDate(end);
  const sameDay = sd.y === ed.y && sd.m === ed.m && sd.d === ed.d;
  return sameDay ? `${plDay(start)}, ${plTime(start)}–${plTime(end)}` : `${plDay(start)}, ${plTime(start)} – ${plDay(end)}, ${plTime(end)}`;
}

/** Krótko do kontekstu modelu: „czw., 10.12 15:00–16:00”. */
export function shortRange(start: Date, end: Date, allDay = false): string {
  return allDay ? `${shortFmt.format(start)} cały dzień` : `${shortFmt.format(start)} ${plTime(start)}–${plTime(end)}`;
}

/** Czas ISO z przesunięciem strefy warszawskiej, np. 2026-12-10T15:00:00+01:00. */
export function isoWarsaw(at: Date): string {
  const { y, m, d } = zonedDate(at);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  const offset = new Intl.DateTimeFormat("en-US", { timeZone: TZ, timeZoneName: "longOffset" })
    .formatToParts(at)
    .find((p) => p.type === "timeZoneName")?.value;
  const off = offset?.replace("GMT", "") || "+00:00";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${y}-${pad(m)}-${pad(d)}T${get("hour")}:${get("minute")}:${get("second")}${off}`;
}

const WEEKDAYS = ["niedziela", "poniedziałek", "wtorek", "środa", "czwartek", "piątek", "sobota"];

/** Tabela 14 dni od dziś: „2026-12-09 środa (dziś)”. Model nie liczy dat sam. */
export function dayTable(now: Date, days = 14): string[] {
  const { y, m, d } = zonedDate(now);
  const out: string[] = [];
  for (let i = 0; i < days; i++) {
    const day = new Date(Date.UTC(y, m - 1, d + i));
    const iso = day.toISOString().slice(0, 10);
    const tag = i === 0 ? " (dziś)" : i === 1 ? " (jutro)" : i === 2 ? " (pojutrze)" : "";
    out.push(`${iso} ${WEEKDAYS[day.getUTCDay()]}${tag}`);
  }
  return out;
}
