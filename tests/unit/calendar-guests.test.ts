import { beforeEach, describe, expect, it } from "vitest";
import { confirmAction, googleExecutor } from "@/lib/commands/actions";
import { buildAliases, emptyRefs } from "@/lib/commands/context";
import { runTool, type ToolContext } from "@/lib/commands/tools";
import { encryptToken } from "@/lib/crypto/envelope";
import { memoryStores } from "@/lib/store/memory";
import type { AccountRecord, PendingActionRecord, Stores } from "@/lib/store/types";
import { fakeGoogle, testKms } from "../fakes";

const kms = testKms();
const S = "sess";
type Call = { method: string; url: string; body: string | null };
let stores: Stores;
let calls: Call[];

function fetcher() {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ method, url, body: typeof init?.body === "string" ? init.body : null });
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    if (method === "POST") return json({ id: "n1", summary: "x", start: { dateTime: "2027-01-05T10:00:00Z" }, end: { dateTime: "2027-01-05T11:00:00Z" } });
    if (method === "PATCH") return json({ id: "ev1" });
    if (/\/events\/ev1/.test(url)) return json({ id: "ev1", summary: "Narada", start: { dateTime: "2027-01-05T10:00:00Z" }, end: { dateTime: "2027-01-05T11:00:00Z" }, attendees: [{ email: "jan@firma.pl", responseStatus: "accepted" }] });
    return json({ items: [] });
  }) as typeof fetch;
}
const data = () => ({ kms, google: fakeGoogle(), accounts: stores.accounts, fetcher: fetcher() });
const action = (p: Partial<PendingActionRecord>): PendingActionRecord => ({
  id: "a1", tool: "create_event", accountId: "acc1", args: {}, summary: "", warning: null, destructive: false, confirmationsNeeded: 1, confirmationsGiven: 0,
  status: "pending", sessionHash: S, conversationId: "", result: null, createdAt: new Date(), expireAt: new Date(Date.now() + 60_000), ...p,
});
const run = async (a: PendingActionRecord) => {
  await stores.actions.create(a);
  return confirmAction(stores, googleExecutor(stores, data()), { id: a.id, sessionHash: S, step: 0, now: new Date() });
};

beforeEach(async () => {
  stores = memoryStores();
  calls = [];
  const now = new Date();
  const rec: AccountRecord = {
    id: "acc1", email: "piotr@example.pl", googleSub: "s", label: "Prywatne", color: "#e11d48", token: await encryptToken(kms, "1//r", "acc1"), grantedScopes: [],
    calendars: [{ id: "primary", name: "Prywatne", primary: true, selected: true }], gmailLabels: [], metadataOnly: false, status: "ok", lastBriefAt: null, createdAt: now, updatedAt: now,
  };
  await stores.accounts.put(rec);
});

describe("goście w wpisach kalendarza", () => {
  it("nowy wpis z gośćmi: propozycja mówi o zaproszeniu, zły adres to błąd", async () => {
    const ctx: ToolContext = { stores, data: data(), settings: await stores.settings.get(), aliases: buildAliases(await stores.accounts.list()), refs: emptyRefs(), now: new Date(), sessionHash: S, conversationId: "c", proposed: [] };
    expect((await runTool(ctx, "create_event", { title: "Narada", start: "2027-01-05T10:00:00+01:00", guests: ["Anna"] })).isError).toBe(true);
    const ok = await runTool(ctx, "create_event", { title: "Narada", start: "2027-01-05T10:00:00+01:00", guests: ["Anna@Firma.pl", "anna@firma.pl"] });
    expect(ok.isError).toBeFalsy();
    const a = (await stores.actions.get(ctx.proposed[0]))!;
    expect(a.args.guests).toBe("anna@firma.pl");
    expect(a.warning).toContain("zaproszenie");
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
  });
  it("wykonanie: attendees i sendUpdates=all tylko z gośćmi", async () => {
    await run(action({ id: "g", args: { calendarId: "primary", title: "Narada", start: "2027-01-05T10:00:00Z", end: "2027-01-05T11:00:00Z", guests: "anna@firma.pl" } }));
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.url).toContain("sendUpdates=all");
    expect(JSON.parse(post.body!).attendees).toEqual([{ email: "anna@firma.pl" }]);
    calls = [];
    await run(action({ id: "n", args: { calendarId: "primary", title: "Sam", start: "2027-01-05T10:00:00Z", end: "2027-01-05T11:00:00Z" } }));
    const plain = calls.find((c) => c.method === "POST")!;
    expect(plain.url).toContain("sendUpdates=none");
    expect(plain.body).not.toContain("attendees");
  });
  it("dopisanie gości do istniejącego wpisu zostawia dotychczasowych", async () => {
    const r = await run(action({ id: "u", tool: "update_event", args: { calendarId: "primary", eventId: "ev1", addGuests: "anna@firma.pl,jan@firma.pl" } }));
    expect(r).toMatchObject({ state: "done", action: { result: expect.stringContaining("zaproszenie") } });
    const patch = calls.find((c) => c.method === "PATCH")!;
    expect(patch.url).toContain("sendUpdates=all");
    expect(JSON.parse(patch.body!).attendees).toEqual([{ email: "jan@firma.pl", responseStatus: "accepted" }, { email: "anna@firma.pl" }]);
  });
});
