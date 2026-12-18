/**
 * Etap 4: reguły powtarzania. Aplikacja (asystent, „usuń to i następne”) pracuje na RRULE jak w Google;
 * Outlook ma własny format (patternedRecurrence). Tu zamiana w obie strony dla typowych reguł:
 * FREQ=DAILY/WEEKLY/MONTHLY/YEARLY, INTERVAL, BYDAY (tydzień), BYMONTHDAY, COUNT, UNTIL.
 * EXDATE i reguły złożone Outlook nie mają: zamiana zwraca null, a asystent mówi, że tego nie zrobi.
 */

export type GraphRecurrence = {
  pattern: { type: "daily" | "weekly" | "absoluteMonthly" | "absoluteYearly"; interval: number; daysOfWeek?: string[]; dayOfMonth?: number; month?: number; firstDayOfWeek?: string };
  range: { type: "noEnd" | "endDate" | "numbered"; startDate: string; endDate?: string; numberOfOccurrences?: number };
};

const DAYS: Record<string, string> = { MO: "monday", TU: "tuesday", WE: "wednesday", TH: "thursday", FR: "friday", SA: "saturday", SU: "sunday" };
const DAYS_BACK = Object.fromEntries(Object.entries(DAYS).map(([k, v]) => [v, k]));

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Ostatni dzień serii w Outlooku (włącznie) z UNTIL. „20261231” to sam dzień. „20261220T075959Z” to chwila:
 * wystąpienie danego dnia wchodzi tylko, gdy zaczyna się nie później niż ona (startMinutes = godzina serii
 * w Warszawie), inaczej seria kończy się dzień wcześniej. Tak „usuń to i następne” nie zostawia tego wystąpienia.
 */
function untilDate(v: string, startMinutes: number): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z?)?$/.exec(v);
  if (!m) return null;
  if (!m[4]) return `${m[1]}-${m[2]}-${m[3]}`;
  const at = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Warsaw", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  let day = Date.UTC(+p.year, +p.month - 1, +p.day);
  if (+p.hour * 60 + +p.minute < startMinutes) day -= 86400_000;
  const d = new Date(day);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/**
 * RRULE (lista linii jak w Google) → Outlook. startDate: dzień pierwszego wystąpienia (YYYY-MM-DD),
 * startMinutes: godzina rozpoczęcia w Warszawie w minutach (0 dla całodniowych).
 */
export function rruleToGraph(lines: string[], startDate: string, startMinutes = 0): GraphRecurrence | null {
  const rules = lines.filter((l) => l.startsWith("RRULE:"));
  if (rules.length !== 1 || lines.some((l) => !l.startsWith("RRULE:"))) return null;
  const parts = Object.fromEntries(rules[0].slice(6).split(";").map((kv) => kv.split("=") as [string, string]));
  const interval = parts.INTERVAL ? Number(parts.INTERVAL) : 1;
  if (!Number.isInteger(interval) || interval < 1) return null;
  const [, sm, sd] = startDate.split("-").map(Number);
  let pattern: GraphRecurrence["pattern"];
  switch (parts.FREQ) {
    case "DAILY":
      pattern = { type: "daily", interval };
      break;
    case "WEEKLY": {
      const days = (parts.BYDAY ?? "").split(",").filter(Boolean);
      if (days.some((d) => !DAYS[d])) return null;
      const startDay = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"][new Date(`${startDate}T12:00:00Z`).getUTCDay()];
      pattern = { type: "weekly", interval, daysOfWeek: days.length ? days.map((d) => DAYS[d]) : [startDay], firstDayOfWeek: "monday" };
      break;
    }
    case "MONTHLY":
      if (parts.BYDAY) return null;
      pattern = { type: "absoluteMonthly", interval, dayOfMonth: parts.BYMONTHDAY ? Number(parts.BYMONTHDAY) : sd };
      break;
    case "YEARLY":
      pattern = { type: "absoluteYearly", interval, dayOfMonth: sd, month: sm };
      break;
    default:
      return null;
  }
  const known = new Set(["FREQ", "INTERVAL", "BYDAY", "BYMONTHDAY", "COUNT", "UNTIL", "WKST"]);
  if (Object.keys(parts).some((k) => !known.has(k))) return null;
  let range: GraphRecurrence["range"] = { type: "noEnd", startDate };
  if (parts.COUNT) range = { type: "numbered", startDate, numberOfOccurrences: Number(parts.COUNT) };
  else if (parts.UNTIL) {
    const end = untilDate(parts.UNTIL, startMinutes);
    if (!end) return null;
    range = { type: "endDate", startDate, endDate: end };
  }
  return { pattern, range };
}

/** Outlook → RRULE (do „usuń to i następne” i opisu dla asystenta). */
export function graphToRrule(r: GraphRecurrence | null | undefined): string[] | null {
  if (!r?.pattern) return null;
  const p = r.pattern;
  const parts: string[] = [];
  switch (p.type) {
    case "daily":
      parts.push("FREQ=DAILY");
      break;
    case "weekly":
      parts.push("FREQ=WEEKLY");
      if (p.daysOfWeek?.length) parts.push(`BYDAY=${p.daysOfWeek.map((d) => DAYS_BACK[d.toLowerCase()]).join(",")}`);
      break;
    case "absoluteMonthly":
      parts.push("FREQ=MONTHLY");
      if (p.dayOfMonth) parts.push(`BYMONTHDAY=${p.dayOfMonth}`);
      break;
    case "absoluteYearly":
      parts.push("FREQ=YEARLY");
      break;
    default:
      return null;
  }
  if (p.interval && p.interval > 1) parts.push(`INTERVAL=${p.interval}`);
  if (r.range?.type === "numbered" && r.range.numberOfOccurrences) parts.push(`COUNT=${r.range.numberOfOccurrences}`);
  if (r.range?.type === "endDate" && r.range.endDate) parts.push(`UNTIL=${r.range.endDate.replace(/-/g, "")}`);
  return [`RRULE:${parts.join(";")}`];
}
