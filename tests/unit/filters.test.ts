import { describe, expect, it } from "vitest";
import { applyExclusions, isExcluded, isImportant, normalizeList } from "@/lib/data/filters";
import { parseFrom, type MailMeta } from "@/lib/google/gmail";

function mail(from: string, labelIds: string[] = ["INBOX"]): MailMeta {
  return { id: from, threadId: "t", from: parseFrom(from), subject: "Temat", date: new Date(), snippet: "treść", labelIds };
}
const none = { senders: [], domains: [], labels: [] };
const labelNames = new Map([
  ["Label_1", "Newslettery"],
  ["Label_2", "Klienci"],
]);

describe("wykluczenia", () => {
  it("wyklucza nadawcę po adresie, bez względu na wielkość liter", () => {
    const ex = { ...none, senders: [" Spam@Sklep.pl "] };
    expect(isExcluded(mail("Sklep <spam@sklep.pl>"), ex, labelNames)).toBe(true);
    expect(isExcluded(mail("Inny <inny@sklep.pl>"), ex, labelNames)).toBe(false);
  });

  it("wyklucza domenę i jej subdomeny, ale nie domenę o podobnej nazwie", () => {
    const ex = { ...none, domains: ["@bank.pl"] };
    expect(isExcluded(mail("a@bank.pl"), ex, labelNames)).toBe(true);
    expect(isExcluded(mail("a@powiadomienia.bank.pl"), ex, labelNames)).toBe(true);
    expect(isExcluded(mail("a@mojbank.pl"), ex, labelNames)).toBe(false);
  });

  it("wyklucza po nazwie etykiety Gmaila", () => {
    const ex = { ...none, labels: ["newslettery"] };
    expect(isExcluded(mail("a@x.pl", ["INBOX", "Label_1"]), ex, labelNames)).toBe(true);
    expect(isExcluded(mail("a@x.pl", ["INBOX", "Label_2"]), ex, labelNames)).toBe(false);
  });

  it("applyExclusions usuwa wykluczone i liczy je", () => {
    const ex = { ...none, domains: ["bank.pl"] };
    const r = applyExclusions([mail("a@bank.pl"), mail("b@firma.pl"), mail("c@bank.pl")], ex, labelNames);
    expect(r.kept.map((m) => m.from.address)).toEqual(["b@firma.pl"]);
    expect(r.excludedCount).toBe(2);
  });

  it("puste listy niczego nie wykluczają", () => {
    expect(applyExclusions([mail("a@x.pl")], none, labelNames).kept).toHaveLength(1);
  });
});

describe("ważność", () => {
  it("etykieta IMPORTANT od Gmaila", () => {
    expect(isImportant(mail("a@x.pl", ["INBOX", "IMPORTANT"]), [])).toBe(true);
    expect(isImportant(mail("a@x.pl"), [])).toBe(false);
  });

  it("VIP po adresie i po domenie", () => {
    expect(isImportant(mail("Anna <Anna@Klient.pl>"), ["anna@klient.pl"])).toBe(true);
    expect(isImportant(mail("jan@klient.pl"), ["anna@klient.pl"])).toBe(false);
    expect(isImportant(mail("jan@biuro.klient.pl"), ["@klient.pl"])).toBe(true);
  });
});

describe("normalizeList", () => {
  it("małe litery, bez pustych i duplikatów", () => {
    expect(normalizeList([" A@B.pl", "a@b.pl", "", "  "])).toEqual(["a@b.pl"]);
  });
});
