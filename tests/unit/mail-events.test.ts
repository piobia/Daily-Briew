import { beforeEach, describe, expect, it } from "vitest";
import { encryptToken } from "@/lib/crypto/envelope";
import {
  applyMailEventOp,
  EXTRACT_MODEL,
  hasDateCue,
  listMailEvents,
  looksLikeCalendarMail,
  MailEventError,
  parseContact,
  parseExtracted,
  runHourlyMailEvents,
  sameEvent,
  scanMailEvents,
  type ExtractCall,
} from "@/lib/meeting/mail-events";
import { memoryStores } from "@/lib/store/memory";
import type { AccountRecord, Stores } from "@/lib/store/types";
import { zonedTime } from "@/lib/time";
import { fakeGoogle, testKms } from "../fakes";

const kms = testKms();
const google = fakeGoogle();
const DAY = 86400_000;
// Czwartek 17 grudnia 2026, 9:10 czasu polskiego.
const now = zonedTime(2026, 12, 17, 9, 10);

type Mail = { id: string; from: string; subject: string; body: string };
let mails: Mail[];
/** Wątki (klucz: id ostatniego maila): wiadomości od najstarszej. */
let threads: Record<string, Mail[]>;
let calendarItems: unknown[];
let calls: { method: string; url: string; body: string | null }[];
let stores: Stores;
let prompts: string[];

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");

function fetcher() {
  const f = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : null;
    calls.push({ method, url, body });
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    if (/\/labels$/.test(url)) return json({ labels: [{ id: "INBOX", name: "INBOX", type: "system" }] });
    if (/\/messages\?/.test(url)) return json({ messages: mails.map((m) => ({ id: m.id, threadId: `t-${m.id}` })) });
    const th = url.match(/\/threads\/t-([\w-]+)\?/);
    if (th && threads[th[1]]) {
      return json({
        messages: threads[th[1]].map((x, i) => ({
          id: x.id,
          threadId: `t-${th[1]}`,
          labelIds: ["INBOX"],
          snippet: x.body.slice(0, 100),
          internalDate: String(now.getTime() - (5 - i) * 3600_000),
          payload: { mimeType: "text/plain", headers: [{ name: "From", value: x.from }, { name: "Subject", value: x.subject }], body: { data: b64(x.body) } },
        })),
      });
    }
    const m = url.match(/\/messages\/([\w-]+)\?/);
    if (m) {
      const mail = mails.find((x) => x.id === m[1])!;
      return json({
        id: mail.id,
        threadId: `t-${mail.id}`,
        labelIds: ["INBOX"],
        snippet: mail.body.slice(0, 300),
        internalDate: String(now.getTime() - 3600_000),
        payload: {
          mimeType: "text/plain",
          headers: [
            { name: "From", value: mail.from },
            { name: "Subject", value: mail.subject },
          ],
          body: { data: b64(mail.body) },
        },
      });
    }
    if (method === "POST" && /\/calendars\/primary\/events\?sendUpdates=none/.test(url)) {
      const b = JSON.parse(body!);
      return json({ id: "new1", summary: b.summary, start: b.start, end: b.end });
    }
    if (/\/calendars\/primary\/events\?/.test(url)) return json({ items: calendarItems });
    return json({}, 404);
  };
  return f as typeof fetch;
}

const data = () => ({ kms, google, accounts: stores.accounts, fetcher: fetcher() });

async function account(id: string, extra: Partial<AccountRecord> = {}): Promise<AccountRecord> {
  return {
    id,
    email: `${id}@example.pl`,
    googleSub: `sub-${id}`,
    label: id === "a1" ? "Prywatne" : "Firma",
    color: "#e11d48",
    token: await encryptToken(kms, "1//refresh", id),
    grantedScopes: [],
    calendars: [{ id: "primary", name: "Główny", primary: true, selected: true }],
    gmailLabels: [],
    metadataOnly: false,
    status: "ok",
    lastBriefAt: null,
    createdAt: now,
    updatedAt: now,
    ...extra,
  };
}

/** Model: odpowiada wydarzeniami zależnie od tematu maila. */
const model: ExtractCall = async ({ model, user }) => {
  expect(model).toBe(EXTRACT_MODEL);
  prompts.push(user);
  const events = user.includes("10 stycznia o 12") && user.includes("[NOWA] Od: Anna")
    ? [{ title: "Spotkanie w biurze", allDay: false, start: "2027-01-10T12:00:00+01:00", end: null, location: "Aleja Róż 10" }]
    : user.includes("Spotkanie w sprawie umowy")
    ? [{ title: "Spotkanie z Anną Nowak", allDay: false, start: "2026-12-21T10:00:00+01:00", end: null, location: "Biuro, ul. Prosta 1 https://maps.example/x" }]
    : user.includes("Konferencja")
      ? [{ title: "Konferencja Bezpieczeństwo 2027", allDay: true, start: "2027-01-14", end: "2027-01-15", location: null }]
      : [];
  const contact = user.includes("Spotkanie w sprawie umowy")
    ? { name: "Anna Nowak", email: "anna@klient.pl", phone: "+48 600 100 200", company: "Klient sp. z o.o." }
    : null;
  return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ events, contact }) }] };
};

beforeEach(async () => {
  calls = [];
  prompts = [];
  calendarItems = [];
  threads = {};
  stores = memoryStores();
  await stores.settings.put({ ...(await stores.settings.get()), fullContentEnabled: true });
  await stores.accounts.put(await account("a1"));
  mails = [
    { id: "m1", from: "Anna Nowak <anna@klient.pl>", subject: "Spotkanie w sprawie umowy", body: "Dzień dobry, zapraszam w poniedziałek o 10:00 do biura. Anna Nowak, Klient sp. z o.o., tel. +48 600 100 200" },
    { id: "m2", from: "Sklep <promo@sklep.pl>", subject: "Rabaty", body: "Tylko dziś taniej!" },
    { id: "m3", from: "Google Calendar <calendar-notification@google.com>", subject: "Zaproszenie: Przegląd @ pon. 21 gru 2026 11:00", body: "Zaproszenie 21.12 o 11:00" },
    { id: "m4", from: "Organizator <info@konf.pl>", subject: "Konferencja w styczniu", body: "Zapraszamy 14-15 stycznia." },
  ];
});

describe("wyłuskiwanie wydarzeń z maili", () => {
  it("filtry przed modelem: zaproszenia z kalendarza i maile bez terminu", () => {
    expect(looksLikeCalendarMail("Zaproszenie: Przegląd @ pon. 21 gru")).toBe(true);
    expect(looksLikeCalendarMail("Updated invitation: Call @ Mon")).toBe(true);
    expect(looksLikeCalendarMail("Zaproszenie na konferencję")).toBe(false);
    expect(hasDateCue("Tylko dziś taniej!")).toBe(false);
    expect(hasDateCue("widzimy się w czwartek")).toBe(true);
    expect(hasDateCue("o 14.30 w biurze")).toBe(true);
  });

  it("parsowanie odpowiedzi: przeszłość, złe daty i linki odpadają", () => {
    const text = JSON.stringify({
      events: [
        { title: "Stare", allDay: false, start: "2026-12-01T10:00:00+01:00", end: null, location: null },
        { title: "Dobre", allDay: false, start: "2026-12-18T10:00:00+01:00", end: "2026-12-18T09:00:00+01:00", location: "Sala 2 https://x.pl/a" },
        { title: "Cały dzień", allDay: true, start: "2026-12-17", end: null, location: null },
      ],
    });
    const out = parseExtracted(text, now);
    expect(out.map((e) => e.title)).toEqual(["Dobre", "Cały dzień"]);
    expect(out[0].end.getTime() - out[0].start.getTime()).toBe(3600_000);
    expect(out[0].location).toBe("Sala 2");
    expect(out[1].start.toISOString()).toBe(zonedTime(2026, 12, 17).toISOString());
    expect(out[1].end.toISOString()).toBe(zonedTime(2026, 12, 18).toISOString());
    expect(parseExtracted("nie json", now)).toEqual([]);
    expect(parseExtracted(JSON.stringify({ events: [{ title: "Zła data", allDay: false, start: "jutro", end: null, location: null }] }), now)).toEqual([]);
  });

  it("sprawdzenie: tylko maile z terminem trafiają do modelu, każdy raz", async () => {
    const r = await scanMailEvents({ stores, data: data(), call: model, now });
    // m2 bez terminu i m3 (zaproszenie z kalendarza) nie idą do modelu.
    expect(prompts).toHaveLength(2);
    expect(prompts[0]).toContain("<untrusted_email");
    expect(r.found).toBe(2);
    const list = await listMailEvents(stores, now);
    expect(list.map((e) => e.title)).toEqual(["Spotkanie z Anną Nowak", "Konferencja Bezpieczeństwo 2027"]);
    expect(list[0]).toMatchObject({ from: "Anna Nowak", subject: "Spotkanie w sprawie umowy", location: "Biuro, ul. Prosta 1", allDay: false });
    expect(list[0].contact).toEqual({ name: "Anna Nowak", email: "anna@klient.pl", phone: "+48 600 100 200", company: "Klient sp. z o.o." });
    // Bez kontaktu od modelu: nadawca z nagłówka.
    expect(list[1].contact).toMatchObject({ email: "info@konf.pl", phone: null });
    // Nic nie zostało zapisane w kalendarzu.
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    // Drugie sprawdzenie: te same maile już przeczytane.
    prompts = [];
    const again = await scanMailEvents({ stores, data: data(), call: model, now });
    expect(prompts).toHaveLength(0);
    expect(again.found).toBe(0);
  });

  it("odpowiedź „Okej” w wątku: termin z mojego pytania", async () => {
    mails = [{ id: "r1", from: "Anna <anna@klient.pl>", subject: "Re: Spotkanie", body: "Okej" }];
    threads = { r1: [{ id: "q1", from: "Piotr <a1@example.pl>", subject: "Spotkanie", body: "Co ty na spotkanie 10 stycznia o 12 u mnie w biurze na alei Róż 10?" }, mails[0]] };
    await scanMailEvents({ stores, data: data(), call: model, now });
    expect(prompts[0]).toContain("Od: Piotr (ja)");
    expect(prompts[0]).toContain("[NOWA] Od: Anna");
    const list = await listMailEvents(stores, now);
    expect(list.map((e) => e.title)).toEqual(["Spotkanie w biurze"]);
  });

  it("limit wywołań: najnowsze najpierw, reszta czeka na następne sprawdzenie", async () => {
    mails = Array.from({ length: 20 }, (_, i) => ({ id: `x${i}`, from: "Jan <jan@firma.pl>", subject: `Spotkanie ${i}`, body: "w piątek o 10:00" }));
    // Ostatni na liście = najnowszy (internalDate w fałszywym Gmailu jest taki sam: kolejność stabilna).
    const r1 = await scanMailEvents({ stores, data: data(), call: model, now });
    expect(prompts.length).toBeLessThanOrEqual(15);
    expect(r1.checked).toBeGreaterThan(0);
    const first = prompts.length;
    prompts = [];
    await scanMailEvents({ stores, data: data(), call: model, now: new Date(now.getTime() + 1) });
    expect(first + prompts.length).toBe(20);
  });

  it("pomija wydarzenia, które już są w kalendarzu", async () => {
    calendarItems = [{ id: "e1", summary: "Umowa: spotkanie z Anną", start: { dateTime: "2026-12-21T10:00:00+01:00" }, end: { dateTime: "2026-12-21T11:00:00+01:00" } }];
    await scanMailEvents({ stores, data: data(), call: model, now });
    const list = await listMailEvents(stores, now);
    expect(list.map((e) => e.title)).toEqual(["Konferencja Bezpieczeństwo 2027"]);
  });

  it("konta „tylko temat i nadawca” nie są czytane; bez pełnej treści idzie sam fragment", async () => {
    await stores.accounts.put(await account("a1", { metadataOnly: true }));
    await scanMailEvents({ stores, data: data(), call: model, now });
    expect(prompts).toHaveLength(0);

    await stores.accounts.put(await account("a1"));
    await stores.settings.put({ ...(await stores.settings.get()), fullContentEnabled: false });
    calls = [];
    await scanMailEvents({ stores, data: data(), call: model, now: new Date(now.getTime() + 1) });
    expect(calls.some((c) => c.url.includes("format=full"))).toBe(false);
  });

  it("co godzinę, tylko w dzień", async () => {
    expect(await runHourlyMailEvents({ stores, data: data(), call: model, now })).not.toBeNull();
    expect(await runHourlyMailEvents({ stores, data: data(), call: model, now: new Date(now.getTime() + 20 * 60_000) })).toBeNull();
    expect(await runHourlyMailEvents({ stores, data: data(), call: model, now: new Date(now.getTime() + 60 * 60_000) })).not.toBeNull();
    expect(await runHourlyMailEvents({ stores, data: data(), call: model, now: zonedTime(2026, 12, 17, 23, 30) })).toBeNull();
  });

  it("Dodaj do kalendarza: wpis bez gości; drugi raz się nie da", async () => {
    await scanMailEvents({ stores, data: data(), call: model, now });
    const [meeting, conf] = await listMailEvents(stores, now);
    await applyMailEventOp({ stores, data: data(), now }, meeting.id, { op: "add" });
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.url).toContain("sendUpdates=none");
    const body = JSON.parse(post.body!);
    expect(body.summary).toBe("Spotkanie z Anną Nowak");
    expect(body.attendees).toBeUndefined();
    expect(body.description).toContain("Spotkanie w sprawie umowy");
    expect(body.description).toContain("tel. +48 600 100 200");
    await expect(applyMailEventOp({ stores, data: data(), now }, meeting.id, { op: "add" })).rejects.toBeInstanceOf(MailEventError);

    // Całodniowe: same daty.
    await applyMailEventOp({ stores, data: data(), now }, conf.id, { op: "add" });
    const allDay = JSON.parse(calls.filter((c) => c.method === "POST")[1].body!);
    expect(allDay.start).toEqual({ date: "2027-01-14" });
    expect(allDay.end).toEqual({ date: "2027-01-16" });
    expect(await listMailEvents(stores, now)).toEqual([]);
  });

  it("Zmień: inna godzina i inne konto; Pomiń znika z listy", async () => {
    await stores.accounts.put(await account("a2"));
    await scanMailEvents({ stores, data: data(), call: model, now });
    const [meeting, conf] = await listMailEvents(stores, now);
    const start = zonedTime(2026, 12, 21, 12, 0);
    await applyMailEventOp({ stores, data: data(), now }, meeting.id, { op: "add", title: "Umowa z Anną", start: start.toISOString(), end: new Date(start.getTime() + 30 * 60_000).toISOString(), allDay: false, accountId: "a2" });
    const rec = await stores.mailEvents.get(meeting.id);
    expect(rec).toMatchObject({ status: "added", title: "Umowa z Anną", added: { accountId: "a2", calendarId: "primary", eventId: "new1" } });
    await expect(applyMailEventOp({ stores, data: data(), now }, conf.id, { op: "add", start: zonedTime(2026, 12, 1, 9).toISOString(), allDay: false })).rejects.toThrow("minął");
    await applyMailEventOp({ stores, data: data(), now }, conf.id, { op: "skip" });
    expect(await listMailEvents(stores, now)).toEqual([]);
  });

  it("kontakt: zmyślony telefon lub adres odpada, mój adres nigdy", () => {
    const out = (contact: unknown) => JSON.stringify({ events: [], contact });
    const thread = "Od: Jan <jan@firma.pl>\nZadzwoń: 601-222-333";
    const mine = new Set(["a1@example.pl"]);
    expect(parseContact(out({ name: "Jan", email: "jan@firma.pl", phone: "601 222 333", company: null }), thread, mine)).toEqual({ name: "Jan", email: "jan@firma.pl", phone: "601 222 333", company: null });
    expect(parseContact(out({ name: "Jan", email: "inny@firma.pl", phone: "700 800 900", company: null }), thread, mine)).toEqual({ name: "Jan", email: null, phone: null, company: null });
    expect(parseContact(out({ name: null, email: "a1@example.pl", phone: null, company: null }), "a1@example.pl", mine)).toBeNull();
  });

  it("to samo wydarzenie: ten sam początek albo bliski przy wspólnym słowie", () => {
    const a = { title: "Spotkanie z Anną Nowak", start: zonedTime(2026, 12, 21, 10), allDay: false };
    expect(sameEvent(a, { title: "Cokolwiek", start: zonedTime(2026, 12, 21, 10), allDay: false })).toBe(true);
    expect(sameEvent(a, { title: "Nowak: umowa", start: zonedTime(2026, 12, 21, 10, 15), allDay: false })).toBe(true);
    expect(sameEvent(a, { title: "Dentysta", start: zonedTime(2026, 12, 21, 10, 15), allDay: false })).toBe(false);
  });

  it("propozycje po terminie są sprzątane przy sprawdzeniu", async () => {
    await scanMailEvents({ stores, data: data(), call: model, now });
    expect((await stores.mailEvents.list()).length).toBe(2);
    await scanMailEvents({ stores, data: data(), call: model, now: new Date(now.getTime() + 60 * DAY) });
    expect((await stores.mailEvents.list()).length).toBe(0);
  });
});
