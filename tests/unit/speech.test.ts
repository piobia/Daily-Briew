import { describe, expect, it } from "vitest";
import { dateWords, hourWords, normalizeScript, numberWords, timeWords } from "@/lib/brief/speech";

describe("normalizator skryptu mówionego", () => {
  it("godziny z przyimkiem w dobrym przypadku", () => {
    expect(normalizeScript("Spotkanie o 9:30.")).toBe("Spotkanie o dziewiątej trzydzieści.");
    expect(normalizeScript("Zadzwoń przed 12:00")).toBe("Zadzwoń przed dwunastą");
    expect(normalizeScript("Lunch po 13:15, na 14:00 przygotuj ofertę")).toBe("Lunch po trzynastej piętnaście, na czternastą przygotuj ofertę");
    expect(normalizeScript("Start 8:05")).toBe("Start ósma zero pięć");
    expect(normalizeScript("o 21:00 i o 22:45")).toBe("o dwudziestej pierwszej i o dwudziestej drugiej czterdzieści pięć");
  });

  it("przedziały godzin", () => {
    expect(normalizeScript("Zarząd 10:00–11:30.")).toBe("Zarząd od dziesiątej do jedenastej trzydzieści.");
    expect(normalizeScript("od 9:00 do 10:00")).toBe("od dziewiątej do dziesiątej");
    expect(normalizeScript("w godz. 14:00-15:00")).toBe("w godz. od czternastej do piętnastej");
  });

  it("daty ISO i numeryczne", () => {
    expect(normalizeScript("Termin 2026-12-11.")).toBe("Termin jedenastego grudnia.");
    expect(normalizeScript("do 3.01.2027 r.")).toBe("do trzeciego stycznia");
    expect(normalizeScript("Płatność do 24.12, potem urlop.")).toBe("Płatność do dwudziestego czwartego grudnia, potem urlop.");
  });

  it("usuwa linki, adresy e-mail, odnośniki i Markdown", () => {
    expect(normalizeScript("Szczegóły: https://example.com/x?y=1 oraz www.firma.pl.")).toBe("Szczegóły: oraz.");
    expect(normalizeScript("Napisz do jan.kowalski@firma.pl w sprawie m3.")).toBe("Napisz do w sprawie.");
    expect(normalizeScript("**Ważne:** _oferta_ (m2)")).toBe("Ważne: oferta");
  });

  it("nie rusza niepoprawnych godzin i dat", () => {
    expect(normalizeScript("wynik 99:99")).toBe("wynik 99:99");
    expect(normalizeScript("wersja 1.13")).toBe("wersja 1.13");
  });

  it("słowa pomocnicze", () => {
    expect(hourWords(2, "gen")).toBe("drugiej");
    expect(hourWords(3, "inst")).toBe("trzecią");
    expect(hourWords(0, "gen")).toBe("północy");
    expect(timeWords(0, 30, "nom")).toBe("zero trzydzieści");
    expect(numberWords(47)).toBe("czterdzieści siedem");
    expect(dateWords(31, 10)).toBe("trzydziestego pierwszego października");
    expect(dateWords(22, 2)).toBe("dwudziestego drugiego lutego");
  });
});
