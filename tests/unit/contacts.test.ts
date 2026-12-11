import { beforeEach, describe, expect, it } from "vitest";
import { contactList, rankContacts, resetContactsCache } from "@/lib/contacts";
import { matchContacts } from "@/lib/contacts-match";
import { encryptToken } from "@/lib/crypto/envelope";
import { splitAddresses } from "@/lib/google/gmail";
import { memoryStores } from "@/lib/store/memory";
import type { AccountRecord, Stores } from "@/lib/store/types";
import { fakeGoogle, testKms } from "../fakes";

const kms = testKms();
let stores: Stores;
let calls: string[];

function fetcher() {
  return (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    if (/\/messages\?/.test(url)) return json({ messages: url.includes("in%3Asent") ? [{ id: "s1", threadId: "t" }] : [{ id: "i1", threadId: "t" }] });
    if (/\/messages\/s1/.test(url)) return json({ id: "s1", threadId: "t", payload: { headers: [{ name: "From", value: "piotr@example.pl" }, { name: "To", value: '"Nowak, Anna" <Anna.Nowak@firma.pl>, jan@firma.pl' }] } });
    if (/\/messages\/i1/.test(url)) return json({ id: "i1", threadId: "t", payload: { headers: [{ name: "From", value: "No Reply <no-reply@sklep.pl>" }, { name: "To", value: "piotr@example.pl" }] } });
    if (/\/events\?/.test(url)) return json({ items: [{ attendees: [{ email: "zenon@biuro.pl", displayName: "Zenon Łukasz" }, { email: "piotr@example.pl", self: true }, { email: "sala@resource.calendar.google.com", resource: true }] }] });
    return json({});
  }) as typeof fetch;
}

beforeEach(async () => {
  stores = memoryStores();
  calls = [];
  resetContactsCache();
  const now = new Date();
  const rec: AccountRecord = {
    id: "acc1", email: "piotr@example.pl", googleSub: "s", label: "P", color: "#000", token: await encryptToken(kms, "1//r", "acc1"), grantedScopes: [],
    calendars: [{ id: "primary", name: "P", primary: true, selected: true }], gmailLabels: [], metadataOnly: false, status: "ok", lastBriefAt: null, createdAt: now, updatedAt: now,
  };
  await stores.accounts.put(rec);
});

describe("podpowiedzi kontaktów", () => {
  it("adresy z nagłówków: przecinek w cudzysłowie należy do nazwy", () => {
    expect(splitAddresses('"Nowak, Anna" <Anna.Nowak@firma.pl>, jan@firma.pl').map((s) => s.address)).toEqual(["anna.nowak@firma.pl", "jan@firma.pl"]);
  });
  it("z poczty i kalendarza, bez moich adresów, automatów i sal; w pamięci przez godzinę", async () => {
    const deps = { stores, data: { kms, google: fakeGoogle(), accounts: stores.accounts, fetcher: fetcher() } };
    const list = await contactList(deps, new Date());
    expect(list.map((c) => c.email).sort()).toEqual(["anna.nowak@firma.pl", "jan@firma.pl", "zenon@biuro.pl"]);
    expect(list.find((c) => c.email === "anna.nowak@firma.pl")!.name).toBe("Nowak, Anna");
    const n = calls.length;
    await contactList(deps, new Date());
    expect(calls.length).toBe(n);
  });
  it("ranking i wykluczenia", () => {
    const r = rankContacts(
      [
        { email: "a@x.pl", name: "", weight: 1 },
        { email: "b@x.pl", name: "", weight: 2 },
        { email: "c@spam.pl", name: "", weight: 9 },
      ],
      new Set(),
      { senders: [], domains: ["spam.pl"] },
    );
    expect(r.map((c) => c.email)).toEqual(["b@x.pl", "a@x.pl"]);
  });
  it("dopasowanie po imieniu bez polskich znaków i po początku adresu", () => {
    const list = [
      { email: "zenon@biuro.pl", name: "Zenon Łukasz" },
      { email: "anna.nowak@firma.pl", name: "Nowak, Anna" },
    ];
    expect(matchContacts(list, "luk").map((c) => c.email)).toEqual(["zenon@biuro.pl"]);
    expect(matchContacts(list, "ann").map((c) => c.email)).toEqual(["anna.nowak@firma.pl"]);
    expect(matchContacts(list, "nowak").map((c) => c.email)).toEqual(["anna.nowak@firma.pl"]);
    expect(matchContacts(list, "")).toEqual([]);
  });
});
