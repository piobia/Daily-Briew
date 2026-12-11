import { describe, expect, it } from "vitest";
import { markupFilter, stripMarkup } from "@/lib/commands/markup";

function stream(parts: string[]): string {
  let out = "";
  const f = markupFilter((t) => (out += t));
  for (const p of parts) f.push(p);
  f.flush();
  return out;
}

describe("znaczniki formatowania modelu w odpowiedzi", () => {
  it("usuwa „antml:response” i znaczniki w nawiasach", () => {
    expect(stripMarkup("antml:response Dzień dobry!").trim()).toBe("Dzień dobry!");
    expect(stripMarkup("<response>Dzień dobry!</response>")).toBe("Dzień dobry!");
    expect(stripMarkup("<response>Tak.</response>")).toBe("Tak.");
    expect(stripMarkup("Spotkanie o 10 < 11 w antenie")).toBe("Spotkanie o 10 < 11 w antenie");
  });

  it("strumień: znacznik rozbity na kawałki nie przecieka, zwykły tekst bez zmian", () => {
    expect(stream(["ant", "ml:resp", "onse Dzień", " dobry! Dziś o piętnastej."])).toBe("Dzień dobry! Dziś o piętnastej.");
    expect(stream(["<", "response>", "Tak", ", jasne."])).toBe("Tak, jasne.");
    expect(stream(["Mam ", "ananasy i ", "antenę."])).toBe("Mam ananasy i antenę.");
    expect(stream(["A", "la ma kota."])).toBe("Ala ma kota.");
  });
});
