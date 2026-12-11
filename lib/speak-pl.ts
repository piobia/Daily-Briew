/*
 * Zdania do czytania na głos (bez zależności serwerowych: używa ich też przeglądarka).
 * Lektor czyta cyfry w rodzaju męskim („2 rzeczy” → „dwa rzeczy”), dlatego liczby i godziny
 * piszemy słowami, z odmianą.
 */

export type Gender = "m" | "f" | "n";

const UNITS = ["zero", "jeden", "dwa", "trzy", "cztery", "pięć", "sześć", "siedem", "osiem", "dziewięć"];
const TEENS = ["dziesięć", "jedenaście", "dwanaście", "trzynaście", "czternaście", "piętnaście", "szesnaście", "siedemnaście", "osiemnaście", "dziewiętnaście"];
const TENS = ["", "", "dwadzieścia", "trzydzieści", "czterdzieści", "pięćdziesiąt", "sześćdziesiąt", "siedemdziesiąt", "osiemdziesiąt", "dziewięćdziesiąt"];
const HUNDREDS = ["", "sto", "dwieście", "trzysta", "czterysta", "pięćset", "sześćset", "siedemset", "osiemset", "dziewięćset"];

/**
 * Liczebnik główny w mianowniku/bierniku (0–999; większe zostają cyframi).
 * Rodzaj żeński: „jedna”, „dwie” (także w 22, 32…); nijaki: „jedno”.
 */
export function numberWords(n: number, gender: Gender = "m"): string {
  if (!Number.isInteger(n) || n < 0 || n > 999) return String(n);
  if (n === 0) return "zero";
  const parts: string[] = [];
  const h = Math.floor(n / 100);
  const rest = n % 100;
  if (h) parts.push(HUNDREDS[h]);
  if (rest >= 10 && rest < 20) parts.push(TEENS[rest - 10]);
  else {
    const t = Math.floor(rest / 10);
    const u = rest % 10;
    if (t) parts.push(TENS[t]);
    if (u) {
      // „jedna/jedno” tylko samodzielnie; 21 to „dwadzieścia jeden” w każdym rodzaju.
      if (u === 1 && n === 1) parts.push(gender === "f" ? "jedna" : gender === "n" ? "jedno" : "jeden");
      else if (u === 2 && gender === "f") parts.push("dwie");
      else parts.push(UNITS[u]);
    }
  }
  return parts.join(" ");
}

/** Forma rzeczownika po liczbie: 1 → one, 2–4 (bez 12–14) → few, reszta → many. */
export function pluralForm(n: number, one: string, few: string, many: string): string {
  if (n === 1) return one;
  const d = n % 10;
  const t = n % 100;
  return d >= 2 && d <= 4 && (t < 12 || t > 14) ? few : many;
}

/** „dwie rzeczy”, „pięć punktów”; `one` to cała fraza dla 1 (np. „jedną rzecz”). */
export function count(n: number, one: string, few: string, many: string, gender: Gender = "m"): string {
  if (n === 1) return one;
  return `${numberWords(n, gender)} ${pluralForm(n, one, few, many)}`;
}

/** „a, b i c”. */
export function joinPl(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} i ${items.at(-1)}`;
}

const HOURS = [
  "północy",
  "pierwszej",
  "drugiej",
  "trzeciej",
  "czwartej",
  "piątej",
  "szóstej",
  "siódmej",
  "ósmej",
  "dziewiątej",
  "dziesiątej",
  "jedenastej",
  "dwunastej",
  "trzynastej",
  "czternastej",
  "piętnastej",
  "szesnastej",
  "siedemnastej",
  "osiemnastej",
  "dziewiętnastej",
  "dwudziestej",
  "dwudziestej pierwszej",
  "dwudziestej drugiej",
  "dwudziestej trzeciej",
];

/** Godzina do powiedzenia po „o” albo „do”: 17:00 → „siedemnastej”, 9:05 → „dziewiątej zero pięć”, 14:30 → „czternastej trzydzieści”. */
export function spokenTime(hour: number, minute: number): string {
  const h = HOURS[hour] ?? String(hour);
  if (!minute) return h;
  return `${h} ${minute < 10 ? `zero ${numberWords(minute)}` : numberWords(minute)}`;
}

/** Godzina chwili w strefie warszawskiej, słowami. */
export function spokenTimeAt(at: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Warsaw", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return spokenTime(get("hour"), get("minute"));
}

/** „Do zrobienia masz trzy punkty: mleko, chleb i masło.” (najwyżej 10 czytanych). */
export function speakNotes(open: { text: string }[]): string {
  if (!open.length) return "Nie masz nic do zrobienia w notatkach.";
  const more = open.length > 10 ? ` i jeszcze ${numberWords(open.length - 10)}` : "";
  return `Do zrobienia masz ${count(open.length, "jedną rzecz", "punkty", "punktów")}: ${joinPl(open.slice(0, 10).map((n) => n.text))}${more}.`;
}
