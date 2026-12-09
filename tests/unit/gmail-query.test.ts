import { describe, expect, it } from "vitest";
import { buildGmailQuery, labelQueryName, parseFrom, toMailMeta } from "@/lib/google/gmail";

const after = new Date("2026-12-09T06:00:00Z");

describe("zapytanie Gmaila", () => {
  it("skrzynka odbiorcza bez Promocji, Społeczności i Aktualizacji, od podanej chwili", () => {
    expect(buildGmailQuery({ after })).toBe(
      `in:inbox -category:promotions -category:social -category:updates after:${after.getTime() / 1000}`,
    );
  });

  it("wybrane etykiety dochodzą jako alternatywa dla skrzynki", () => {
    const q = buildGmailQuery({ after, labels: ["Klienci", "Projekty/Brief 2026"] });
    expect(q.startsWith("{in:inbox label:klienci label:projekty-brief-2026} -category:promotions")).toBe(true);
  });

  it("nazwa etykiety nie przemyca składni zapytania", () => {
    expect(labelQueryName('a" OR from:(x) {y}')).toBe("a-or-from-x-y");
  });
});

describe("nagłówek From", () => {
  it("nazwa i adres", () => {
    expect(parseFrom('"Kowalski, Jan" <Jan.Kowalski@Firma.PL>')).toEqual({ name: "Kowalski, Jan", address: "jan.kowalski@firma.pl", domain: "firma.pl" });
  });
  it("sam adres", () => {
    expect(parseFrom("biuro@certisec.net")).toEqual({ name: "biuro@certisec.net", address: "biuro@certisec.net", domain: "certisec.net" });
  });
});

describe("metadane wiadomości", () => {
  it("wyciąga nagłówki, datę i etykiety", () => {
    const m = toMailMeta({
      id: "m1",
      threadId: "t1",
      labelIds: ["INBOX", "IMPORTANT"],
      snippet: "Cześć",
      internalDate: String(after.getTime()),
      payload: { headers: [{ name: "From", value: "Anna <anna@x.pl>" }, { name: "subject", value: "Oferta" }] },
    });
    expect(m).toMatchObject({ id: "m1", subject: "Oferta", snippet: "Cześć", labelIds: ["INBOX", "IMPORTANT"] });
    expect(m.from.address).toBe("anna@x.pl");
    expect(m.date.toISOString()).toBe(after.toISOString());
  });
  it("brak tematu", () => {
    expect(toMailMeta({ id: "m", threadId: "t" }).subject).toBe("(bez tematu)");
  });
});
