/**
 * Normalizator skryptu mówionego: usuwa linki i adresy e-mail, zamienia godziny
 * i daty na polskie słowa w odpowiednim przypadku („o dziewiątej trzydzieści”,
 * „jedenastego grudnia”), czyści znaczniki Markdown.
 */

const HOURS = [
  "",
  "pierwsza",
  "druga",
  "trzecia",
  "czwarta",
  "piąta",
  "szósta",
  "siódma",
  "ósma",
  "dziewiąta",
  "dziesiąta",
  "jedenasta",
  "dwunasta",
  "trzynasta",
  "czternasta",
  "piętnasta",
  "szesnasta",
  "siedemnasta",
  "osiemnasta",
  "dziewiętnasta",
  "dwudziesta",
];

const ONES = ["", "jeden", "dwa", "trzy", "cztery", "pięć", "sześć", "siedem", "osiem", "dziewięć"];
const TEENS = ["dziesięć", "jedenaście", "dwanaście", "trzynaście", "czternaście", "piętnaście", "szesnaście", "siedemnaście", "osiemnaście", "dziewiętnaście"];
const TENS = ["", "", "dwadzieścia", "trzydzieści", "czterdzieści", "pięćdziesiąt"];

const DAYS_GEN = [
  "",
  "pierwszego",
  "drugiego",
  "trzeciego",
  "czwartego",
  "piątego",
  "szóstego",
  "siódmego",
  "ósmego",
  "dziewiątego",
  "dziesiątego",
  "jedenastego",
  "dwunastego",
  "trzynastego",
  "czternastego",
  "piętnastego",
  "szesnastego",
  "siedemnastego",
  "osiemnastego",
  "dziewiętnastego",
  "dwudziestego",
];
const MONTHS_GEN = ["", "stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca", "lipca", "sierpnia", "września", "października", "listopada", "grudnia"];

/** Przypadek godziny zależny od przyimka: o 9:30 → o dziewiątej, przed 9:30 → przed dziewiątą. */
type Case = "nom" | "gen" | "inst";
const PREP_CASE: Record<string, Case> = {
  o: "gen", // miejscownik ma tę samą końcówkę co dopełniacz: o dziewiątej
  po: "gen",
  od: "gen",
  do: "gen",
  około: "gen",
  koło: "gen",
  przed: "inst",
  między: "inst",
  za: "inst",
  na: "inst", // biernik ma tę samą końcówkę co narzędnik: na dziewiątą
};

function inflectWord(w: string, c: Case): string {
  if (c === "nom") return w;
  const stem = w.slice(0, -1); // bez końcowego „a”
  if (c === "gen") return w === "druga" ? "drugiej" : `${stem}ej`;
  return `${stem}ą`;
}

export function hourWords(h: number, c: Case): string {
  if (h === 0 || h === 24) return { nom: "północ", gen: "północy", inst: "północą" }[c];
  const nom = h <= 20 ? HOURS[h] : `dwudziesta ${HOURS[h - 20]}`;
  return nom
    .split(" ")
    .map((w) => inflectWord(w, c))
    .join(" ");
}

export function numberWords(n: number): string {
  if (n === 0) return "zero";
  if (n < 10) return ONES[n];
  if (n < 20) return TEENS[n - 10];
  return [TENS[Math.floor(n / 10)], ONES[n % 10]].filter(Boolean).join(" ");
}

function minuteWords(m: number): string {
  if (m === 0) return "";
  return m < 10 ? `zero ${numberWords(m)}` : numberWords(m);
}

export function timeWords(h: number, m: number, c: Case): string {
  if (h === 0 && m > 0) return `zero ${minuteWords(m)}`;
  return [hourWords(h, c), minuteWords(m)].filter(Boolean).join(" ");
}

export function dateWords(day: number, month: number): string {
  const d = day <= 20 ? DAYS_GEN[day] : day < 30 ? `dwudziestego ${DAYS_GEN[day - 20]}` : day === 30 ? "trzydziestego" : "trzydziestego pierwszego";
  return `${d} ${MONTHS_GEN[month]}`;
}

const validTime = (h: number, m: number) => h >= 0 && h <= 24 && m >= 0 && m < 60;
const validDate = (d: number, m: number) => d >= 1 && d <= 31 && m >= 1 && m <= 12;

export function normalizeScript(text: string): string {
  let s = text;
  // Linki i adresy e-mail nie nadają się do czytania na głos.
  // Końcowa interpunkcja zostaje w zdaniu.
  s = s.replace(/\b(?:https?:\/\/|www\.)\S+?(?=[.,;:!?)]*(?:\s|$))/gi, "");
  s = s.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "");
  // Markdown i odnośniki techniczne.
  s = s.replace(/[*_#`>|]+/g, "").replace(/\[(m|e)\d+\]/g, "").replace(/\b[me]\d+\b/g, "");
  // Daty ISO i numeryczne → „jedenastego grudnia” (rok pomijamy).
  s = s.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (all, _y, mo, d) => (validDate(+d, +mo) ? dateWords(+d, +mo) : all));
  s = s.replace(/\b(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?(?:\s*r\.)?(?=[\s,;:!?)]|\.(?:\s|$)|$)/g, (all, d, mo) =>
    validDate(+d, +mo) ? dateWords(+d, +mo) : all,
  );
  // Przedziały godzin: 10:00–11:30 → od dziesiątej do jedenastej trzydzieści.
  s = s.replace(/\b(?:(od)\s+)?(\d{1,2}):(\d{2})\s*(?:[-–—]|do)\s*(\d{1,2}):(\d{2})\b/gi, (all, _od, h1, m1, h2, m2) =>
    validTime(+h1, +m1) && validTime(+h2, +m2) ? `od ${timeWords(+h1, +m1, "gen")} do ${timeWords(+h2, +m2, "gen")}` : all,
  );
  // Pojedyncze godziny z przyimkiem albo bez.
  s = s.replace(/(^|[^\p{L}\d])(?:([\p{L}]+)\s+)?(\d{1,2}):(\d{2})\b/gu, (all, pre, word: string | undefined, h, m) => {
    if (!validTime(+h, +m)) return all;
    const c = word ? (PREP_CASE[word.toLowerCase()] ?? "nom") : "nom";
    return `${pre}${word ? `${word} ` : ""}${timeWords(+h, +m, c)}`;
  });
  return s
    .replace(/\(\s*\)/g, "")
    .replace(/[ \t]+([,.;:!?])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
