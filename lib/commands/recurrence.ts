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

/**
 * „To i następne”: skraca serię tak, żeby kończyła się przed wystąpieniem `from`.
 * Każda reguła RRULE dostaje UNTIL (COUNT i stare UNTIL znikają); EXDATE i inne linie zostają,
 * a daty RDATE od `from` w górę wypadają. Seria całodniowa dostaje UNTIL jako datę dnia przed.
 */
export function cutRecurrence(lines: string[], from: Date, allDay: boolean): string[] {
  let until: string;
  if (allDay) {
    const { y, m, d } = zonedDate(new Date(from.getTime() - 12 * 3600_000));
    until = `${y}${String(m).padStart(2, "0")}${String(d).padStart(2, "0")}`;
  } else {
    until = new Date(from.getTime() - 1000).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  }
  return lines.flatMap((line) => {
    if (/^RRULE:/i.test(line)) {
      const parts = line
        .slice(6)
        .split(";")
        .filter((x) => x && !/^(UNTIL|COUNT)=/i.test(x));
      return [`RRULE:${[...parts, `UNTIL=${until}`].join(";")}`];
    }
    if (/^RDATE/i.test(line)) {
      const [head, values] = line.split(":");
      const keep = (values ?? "").split(",").filter((v) => v && rdateValue(v) < from.getTime());
      return keep.length ? [`${head}:${keep.join(",")}`] : [];
    }
    return [line];
  });
}

/** RDATE w formie 20261215 albo 20261215T090000(Z): tylko do porównania z granicą cięcia (dzień wystarczy). */
function rdateValue(v: string): number {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2}))?/.exec(v);
  if (!m) return 0;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
}
