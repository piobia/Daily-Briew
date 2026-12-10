/**
 * Czas w strefie Europe/Warsaw bez zewnętrznych bibliotek. Przesunięcie strefy
 * bierzemy z Intl, więc zmiana czasu (marzec, październik) jest uwzględniona.
 */
export const TZ = "Europe/Warsaw";

/** Przesunięcie strefy względem UTC w minutach w danej chwili (np. 60 zimą, 120 latem). */
export function tzOffsetMinutes(at: Date, tz = TZ): number {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longOffset" })
    .formatToParts(at)
    .find((p) => p.type === "timeZoneName")?.value;
  const m = name?.match(/GMT([+-])(\d{2}):?(\d{2})?/);
  if (!m) return 0;
  const sign = m[1] === "-" ? -1 : 1;
  return sign * (Number(m[2]) * 60 + Number(m[3] ?? 0));
}

/** Data kalendarzowa (rok, miesiąc 1–12, dzień) w strefie. */
export function zonedDate(at: Date, tz = TZ): { y: number; m: number; d: number } {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { y: get("year"), m: get("month"), d: get("day") };
}

/** Chwila (UTC), w której w strefie jest podana data i godzina. */
export function zonedTime(y: number, m: number, d: number, hh = 0, mm = 0, tz = TZ): Date {
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  // Dwa przybliżenia wystarczą także w dniu zmiany czasu.
  let t = guess - tzOffsetMinutes(new Date(guess), tz) * 60_000;
  t = guess - tzOffsetMinutes(new Date(t), tz) * 60_000;
  return new Date(t);
}

export function startOfZonedDay(at: Date, tz = TZ): Date {
  const { y, m, d } = zonedDate(at, tz);
  return zonedTime(y, m, d, 0, 0, tz);
}

/** Okno kalendarza briefu: od początku dzisiejszego dnia do jutra 12:00 (czas warszawski). */
export function calendarWindow(now: Date, tz = TZ): { from: Date; to: Date } {
  const { y, m, d } = zonedDate(now, tz);
  const from = zonedTime(y, m, d, 0, 0, tz);
  const tomorrow = new Date(Date.UTC(y, m - 1, d + 1));
  const to = zonedTime(tomorrow.getUTCFullYear(), tomorrow.getUTCMonth() + 1, tomorrow.getUTCDate(), 12, 0, tz);
  return { from, to };
}

/** Okno kalendarza briefu tygodniowego: od dziś do końca przyszłej niedzieli. */
export function weekAheadWindow(now: Date, tz = TZ): { from: Date; to: Date } {
  const { y, m, d } = zonedDate(now, tz);
  const from = zonedTime(y, m, d, 0, 0, tz);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = niedziela
  const toSunday = (7 - wd) % 7; // najbliższa niedziela (dziś, jeśli niedziela)
  const end = new Date(Date.UTC(y, m - 1, d + toSunday + 8)); // poniedziałek po przyszłej niedzieli, 0:00
  return { from, to: zonedTime(end.getUTCFullYear(), end.getUTCMonth() + 1, end.getUTCDate(), 0, 0, tz) };
}
