import { beforeEach, describe, expect, it } from "vitest";
import { confirmAction, googleExecutor } from "@/lib/commands/actions";
import { calendarStep } from "@/lib/commands/calendar-view";
import { focusLine, type Refs } from "@/lib/commands/context";
import { encryptToken } from "@/lib/crypto/envelope";
import { memoryStores } from "@/lib/store/memory";
import type { AccountRecord, Stores } from "@/lib/store/types";
import { zonedDate, zonedTime } from "@/lib/time";
import { fakeGoogle, testKms } from "../fakes";

const kms = testKms();
const google = fakeGoogle();

function tomorrow(h: number): Date {
  const { y, m, d } = zonedDate(new Date());
  const t = new Date(Date.UTC(y, m - 1, d + 1));
  return zonedTime(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate(), h, 0);
}
const ymd = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw" }).format(d);

type Call = { method: string; url: string; body: string | null };
let stores: Stores;
let calls: Call[];

function fetcher() {
  const ev = { id: "ev1", summary: "Spotkanie z Anną", location: "Biuro", start: { dateTime: tomorrow(10).toISOString() }, end: { dateTime: tomorrow(11).toISOString() } };
  const f = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ method, url, body: typeof init?.body === "string" ? init.body : null });
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    if (/\/events\/ev1/.test(url)) return method === "DELETE" ? new Response(null, { status: 204 }) : json(ev);
    if (/\/events\?sendUpdates=none/.test(url) && method === "POST") return json({ id: "new1", summary: "x", start: ev.start, end: ev.end });
    if (/\/events\?/.test(url)) return json({ items: [ev] });
    return new Response("{}", { status: 404 });
  };
  return f as typeof fetch;
}

const deps = () => ({ stores, data: { kms, google, accounts: stores.accounts, fetcher: fetcher() } });
const S = "session-hash";

beforeEach(async () => {
  stores = memoryStores();
  calls = [];
  const now = new Date(2026, 0, 1);
  const rec: AccountRecord = {
    id: "acc1", email: "acc1@example.pl", googleSub: "sub-acc1", label: "Prywatne", color: "#e11d48",
    token: await encryptToken(kms, "1//refresh", "acc1"), grantedScopes: [],
    calendars: [{ id: "primary", name: "Prywatne", primary: true, selected: true }],
    gmailLabels: [], metadataOnly: false, status: "ok", lastBriefAt: null, createdAt: now, updatedAt: now,
  };
  await stores.accounts.put(rec);
});

describe("zakładka Kalendarz", () => {
  it("lista: wydarzenia z odnośnikami i kalendarze do wyboru", async () => {
    const r = await calendarStep(deps(), { sessionHash: S, now: new Date() });
    expect(r.events).toEqual([expect.objectContaining({ ref: "e1", title: "Spotkanie z Anną", account: "Prywatne", color: "#e11d48", location: "Biuro" })]);
    expect(r.calendars).toEqual([{ alias: "k1", name: "Prywatne", account: "Prywatne", color: "#e11d48", calendarId: "primary", accountId: "acc1" }]);
    // Ta sama rozmowa co asystent: odnośnik e1 jest zapisany.
    const conv = await stores.conversations.get(r.conversationId);
    expect(JSON.parse(conv!.refsJson).items.e1.eventId).toBe("ev1");
    expect(calls.every((c) => c.method === "GET")).toBe(true);
  });

  it("dodanie: tylko propozycja, zapis dopiero po potwierdzeniu", async () => {
    const r = await calendarStep(deps(), {
      sessionHash: S,
      now: new Date(),
      edit: { op: "create", title: "Dentysta", date: ymd(tomorrow(15)), time: "15:00", minutes: 30, calendar: "k1" },
    });
    expect(r.note).toBeNull();
    expect(r.action?.summary).toContain("Dentysta");
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    const done = await confirmAction(stores, googleExecutor(stores, deps().data), { sessionHash: S, id: r.action!.id, step: 0, now: new Date() });
    expect(done).toMatchObject({ state: "done" });
    const post = calls.find((c) => c.method === "POST")!;
    const body = JSON.parse(post.body!);
    expect(body.summary).toBe("Dentysta");
    expect(new Date(body.end.dateTime).getTime() - new Date(body.start.dateTime).getTime()).toBe(30 * 60_000);
  });

  it("zmiana godziny wydarzenia z listy", async () => {
    const list = await calendarStep(deps(), { sessionHash: S, now: new Date() });
    const r = await calendarStep(deps(), { sessionHash: S, conversationId: list.conversationId, now: new Date(), edit: { op: "update", ref: "e1", time: "12:00" } });
    expect(r.action?.summary).toContain("nowy termin");
    expect(r.conversationId).toBe(list.conversationId);
    const conv = await stores.conversations.get(r.conversationId);
    expect(conv!.messagesJson).toContain("Na ekranie kalendarza zaproponowałem");
  });

  it("usunięcie wymaga dwóch potwierdzeń", async () => {
    const list = await calendarStep(deps(), { sessionHash: S, now: new Date() });
    const r = await calendarStep(deps(), { sessionHash: S, conversationId: list.conversationId, now: new Date(), edit: { op: "delete", ref: "e1" } });
    expect(r.action?.destructive).toBe(true);
    const ex = googleExecutor(stores, deps().data);
    const first = await confirmAction(stores, ex, { sessionHash: S, id: r.action!.id, step: 0, now: new Date() });
    expect(first).toMatchObject({ state: "needs-second" });
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("nieznany odnośnik: komunikat zamiast propozycji", async () => {
    const r = await calendarStep(deps(), { sessionHash: S, now: new Date(), edit: { op: "delete", ref: "e9" } });
    expect(r.action).toBeNull();
    expect(r.note).toContain("Odśwież kalendarz");
  });

  it("asystent wie, które wydarzenie jest otwarte", () => {
    const refs: Refs = { items: { e1: { kind: "event", accountId: "a", calendarId: "c", eventId: "x", title: "Spotkanie", start: tomorrow(10).toISOString(), end: tomorrow(11).toISOString(), allDay: false } }, nextEvent: 2 };
    expect(focusLine(refs, "e1")).toContain("otwarte wydarzenie e1: „Spotkanie”");
    expect(focusLine(refs, "e7")).toBe("");
    expect(focusLine(refs, null)).toBe("");
  });
});
