/* Zdania do czytania na głos (bez zależności serwerowych: używa ich też przeglądarka). */

/** Polska liczba mnoga: 1 → `one`, 2–4 (bez 12–14) → „N few”, reszta → „N many”. */
export function count(n: number, one: string, few: string, many: string): string {
  if (n === 1) return one;
  const d = n % 10;
  const t = n % 100;
  return d >= 2 && d <= 4 && (t < 12 || t > 14) ? `${n} ${few}` : `${n} ${many}`;
}

/** „a, b i c”. */
export function joinPl(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} i ${items.at(-1)}`;
}

/** „Do zrobienia masz 3 punkty: mleko, chleb i masło.” (najwyżej 10 czytanych). */
export function speakNotes(open: { text: string }[]): string {
  if (!open.length) return "Nie masz nic do zrobienia w notatkach.";
  const more = open.length > 10 ? ` i jeszcze ${open.length - 10}` : "";
  return `Do zrobienia masz ${count(open.length, "jedną rzecz", "punkty", "punktów")}: ${joinPl(open.slice(0, 10).map((n) => n.text))}${more}.`;
}
