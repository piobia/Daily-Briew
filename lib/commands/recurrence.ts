import { zonedDate, zonedTime } from "../time";

export const DAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;
export type Day = (typeof DAYS)[number];
export type Repeat = { freq: "daily" | "weekly" | "monthly"; days?: Day[]; interval?: number; until?: string; count?: number };

const JS_DAY: Day[] = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const PL_DAYS: Record<Day, string> = { MO: "poniedziałki", TU: "wtorki", WE: "środy", TH: "czwartki", FR: "piątki", SA: "soboty", SU: "niedziele" };

/** Dzień tygodnia chwili w strefie warszawskiej. */
export function dayOf(at: Date): Day {
  const { y, m, d } = zonedDate(at);
  return JS_DAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

/**
 * Reguła RRULE składana w kodzie (model podaje tylko pola, nigdy surowy tekst reguły).
 * Zwraca błąd do przekazania modelowi albo regułę.
 */
export function buildRule(r: Repeat, start: Date): { rule: string } | { error: string } {
  const days = r.days?.length ? [...new Set(r.days)].sort((a, b) => DAYS.indexOf(a) - DAYS.indexOf(b)) : null;
  if (days && r.freq !== "weekly") return { error: "Dni tygodnia podaje się tylko przy powtarzaniu co tydzień." };
  if (days && !days.includes(dayOf(start))) return { error: "Początek musi wypadać w jeden z dni powtarzania (pierwsze wystąpienie)." };
  if (r.until && r.count) return { error: "Podaj datę końca albo liczbę powtórzeń, nie oba." };
  const parts = [`FREQ=${r.freq.toUpperCase()}`];
  if (r.interval && r.interval > 1) parts.push(`INTERVAL=${r.interval}`);
  if (days) parts.push(`BYDAY=${days.join(",")}`);
  if (r.count) parts.push(`COUNT=${r.count}`);
  if (r.until) {
    const [y, m, d] = r.until.split("-").map(Number);
    const end = zonedTime(y, m, d, 23, 59);
    if (end <= start) return { error: "Data końca powtarzania musi być po początku." };
    parts.push(`UNTIL=${end.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}`);
  }
  return { rule: `RRULE:${parts.join(";")}` };
}

/** Opis do propozycji: „co tydzień we wtorki i czwartki, do 31.03.2027”. */
export function describeRepeat(r: Repeat): string {
  const n = r.interval && r.interval > 1 ? r.interval : 1;
  const base =
    r.freq === "daily" ? (n > 1 ? `co ${n} dni` : "codziennie") : r.freq === "monthly" ? (n > 1 ? `co ${n} miesiące` : "co miesiąc") : n > 1 ? `co ${n} tygodnie` : "co tydzień";
  const days = r.days?.length ? ` w ${listPl(r.days.map((d) => PL_DAYS[d]))}` : "";
  const end = r.until ? `, do ${r.until.split("-").reverse().join(".")}` : r.count ? `, ${r.count} razy` : ", bez daty końca";
  return `${base}${days}${end}`;
}

function listPl(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} i ${items.at(-1)}`;
}
