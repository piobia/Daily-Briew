import { beforeEach, describe, expect, it } from "vitest";
import { confirmAction, googleExecutor } from "@/lib/commands/actions";
import { buildAliases, emptyRefs, eventRef } from "@/lib/commands/context";
import { cutRecurrence } from "@/lib/commands/recurrence";
import { runTool, type ToolContext } from "@/lib/commands/tools";
import { setKmsForTests } from "@/lib/crypto";
import { encryptToken } from "@/lib/crypto/envelope";
import { toCalEvent } from "@/lib/google/calendar";
import { DEFAULT_SETTINGS, type AccountRecord, type Stores } from "@/lib/store/types";
import { zonedTime } from "@/lib/time";
import { fakeGoogle, testKms } from "../fakes";
import { useTestEnv } from "../helpers";

const kms = testKms();
const google = fakeGoogle();

type Call = { method: string; url: string; body: string | null };

/** Seria „Joga” co tydzień we wtorki od 1.12.2026 18:00; wystąpienie z 15.12 i zwykłe wydarzenie „single”. */
const MASTER = {
  id: "joga",
  summary: "Joga",
  start: { dateTime: "2026-12-01T18:00:00+01:00", timeZone: "Europe/Warsaw" },
  end: { dateTime: "2026-12-01T19:00:00+01:00", timeZone: "Europe/Warsaw" },
  recurrence: ["RRULE:FREQ=WEEKLY;BYDAY=TU;COUNT=20", "EXDATE;TZID=Europe/Warsaw:20261208T180000"],
};
const INSTANCE = {
  id: "joga_20261215T170000Z",
  summary: "Joga",
  recurringEventId: "joga",
  originalStartTime: { dateTime: "2026-12-15T18:00:00+01:00" },
  start: { dateTime: "2026-12-15T18:00:00+01:00" },
  end: { dateTime: "2026-12-15T19:00:00+01:00" },
};
const FIRST = { ...INSTANCE, id: "joga_20261201T170000Z", originalStartTime: MASTER.start, start: MASTER.start, end: MASTER.end };
const SINGLE = { id: "single", summary: "Dentysta", start: { dateTime: "2026-12-16T10:00:00+01:00" }, end: { dateTime: "2026-12-16T11:00:00+01:00" } };
const BY_ID: Record<string, unknown> = { joga: MASTER, [INSTANCE.id]: INSTANCE, [FIRST.id]: FIRST, single: SINGLE };

let stores: Stores;
let calls: Call[];

function fetcher() {
  const f = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ method, url, body: typeof init?.body === "string" ? init.body : null });
    const id = decodeURIComponent(/\/events\/([^?]+)/.exec(url)?.[1] ?? "");
    const ev = BY_ID[id];
    if (!ev) return new Response("{}", { status: 404 });
    if (method === "DELETE") return new Response(null, { status: 204 });
    return new Response(JSON.stringify(ev), { status: 200 });
  };
  return f as typeof fetch;
}

function data() {
  return { kms, google, accounts: stores.accounts, fetcher: fetcher() };
}

async function ctx(): Promise<ToolContext> {
  return {
    stores,
    data: data(),
    settings: await stores.settings.get(),
    aliases: buildAliases(await stores.accounts.list()),
    refs: emptyRefs(),
    now: new Date("2026-12-11T08:00:00Z"),
    sessionHash: "sess-A",
    conversationId: "c1",
    proposed: [],
  };
}

function refFor(c: ToolContext, raw: object) {
  return eventRef(c.refs, toCalEvent(raw as Parameters<typeof toCalEvent>[0], "primary")!, "acc1");
}

async function confirmTwice(id: string) {
  const exec = googleExecutor(stores, data());
  await confirmAction(stores, exec, { id, sessionHash: "sess-A", step: 0, now: new Date("2026-12-11T08:00:00Z") });
  return confirmAction(stores, exec, { id, sessionHash: "sess-A", step: 1, now: new Date("2026-12-11T08:00:00Z") });
}

const writes = () => calls.filter((c) => c.method !== "GET");

beforeEach(async () => {
  stores = useTestEnv().stores;
  setKmsForTests(kms);
  calls = [];
  const rec: AccountRecord = {
    id: "acc1",
    email: "acc1@example.pl",
    googleSub: "sub-acc1",
    label: "Prywatne",
    color: "#4f46e5",
    token: await encryptToken(kms, "1//refresh", "acc1"),
    grantedScopes: [],
    calendars: [{ id: "primary", name: "Prywatne", primary: true, selected: true }],
    gmailLabels: [],
    metadataOnly: false,
    status: "ok",
    lastBriefAt: null,
    createdAt: new Date(2026, 0, 1),
    updatedAt: new Date(2026, 0, 1),
  };
  await stores.accounts.put(rec);
  await stores.settings.put({ ...DEFAULT_SETTINGS });
});

describe("usuwanie wydarzeń cyklicznych", () => {
  it("wystąpienie serii bez scope: pytanie o zakres, bez propozycji i bez zapisu", async () => {
    const c = await ctx();
    const out = await runTool(c, "delete_event", { ref: refFor(c, INSTANCE) });
    expect(out.isError).toBeFalsy();
    expect(out.content).toContain("cykliczne");
    expect(out.content).toContain("scope");
    expect(c.proposed).toHaveLength(0);
    expect(writes()).toHaveLength(0);
  });

  it("zwykłe wydarzenie: jak dotąd, bez pytania o zakres", async () => {
    const c = await ctx();
    await runTool(c, "delete_event", { ref: refFor(c, SINGLE) });
    expect(c.proposed).toHaveLength(1);
    const a = (await stores.actions.get(c.proposed[0]))!;
    expect(a.confirmationsNeeded).toBe(2);
    expect(a.args).toEqual({ calendarId: "primary", eventId: "single" });
  });

  it("tylko to wystąpienie: usuwa wystąpienie, seria zostaje", async () => {
    const c = await ctx();
    await runTool(c, "delete_event", { ref: refFor(c, INSTANCE), scope: "one" });
    const a = (await stores.actions.get(c.proposed[0]))!;
    expect(a.summary).toContain("tylko to wystąpienie");
    expect(a.confirmationsNeeded).toBe(2);
    const r = await confirmTwice(a.id);
    expect(r.ok && r.state).toBe("done");
    expect(writes()).toEqual([expect.objectContaining({ method: "DELETE", url: expect.stringContaining(`/events/${INSTANCE.id}?sendUpdates=none`) })]);
  });

  it("cała seria: usuwa wydarzenie główne", async () => {
    const c = await ctx();
    await runTool(c, "delete_event", { ref: refFor(c, INSTANCE), scope: "all" });
    const a = (await stores.actions.get(c.proposed[0]))!;
    expect(a.summary).toContain("całą serię");
    await confirmTwice(a.id);
    expect(writes()).toEqual([expect.objectContaining({ method: "DELETE", url: expect.stringContaining("/events/joga?sendUpdates=none") })]);
  });

  it("to i następne: seria kończy się przed tym wystąpieniem, EXDATE zostaje, COUNT znika", async () => {
    const c = await ctx();
    await runTool(c, "delete_event", { ref: refFor(c, INSTANCE), scope: "following" });
    const a = (await stores.actions.get(c.proposed[0]))!;
    expect(a.summary).toContain("wszystkie następne");
    const r = await confirmTwice(a.id);
    expect(r.ok && r.state).toBe("done");
    const w = writes();
    expect(w).toHaveLength(1);
    expect(w[0].method).toBe("PATCH");
    expect(w[0].url).toContain("/events/joga?sendUpdates=none");
    expect(JSON.parse(w[0].body!)).toEqual({
      recurrence: ["RRULE:FREQ=WEEKLY;BYDAY=TU;UNTIL=20261215T165959Z", "EXDATE;TZID=Europe/Warsaw:20261208T180000"],
    });
  });

  it("to i następne od pierwszego wystąpienia: usuwa całą serię", async () => {
    const c = await ctx();
    await runTool(c, "delete_event", { ref: refFor(c, FIRST), scope: "following" });
    const r = await confirmTwice(c.proposed[0]);
    expect(r.ok && r.action.result).toContain("całą serię");
    expect(writes()).toEqual([expect.objectContaining({ method: "DELETE", url: expect.stringContaining("/events/joga?") })]);
  });

  it("lista wydarzeń oznacza wystąpienia serii", () => {
    expect(toCalEvent(INSTANCE as Parameters<typeof toCalEvent>[0], "primary")!.recurringEventId).toBe("joga");
    expect(toCalEvent(SINGLE as Parameters<typeof toCalEvent>[0], "primary")!.recurringEventId).toBeNull();
  });
});

describe("cutRecurrence", () => {
  it("seria całodniowa dostaje UNTIL jako dzień przed", () => {
    expect(cutRecurrence(["RRULE:FREQ=DAILY;UNTIL=20270101"], zonedTime(2026, 12, 15), true)).toEqual(["RRULE:FREQ=DAILY;UNTIL=20261214"]);
  });
  it("RDATE od granicy wypada", () => {
    const out = cutRecurrence(["RRULE:FREQ=WEEKLY", "RDATE:20261201T090000Z,20261220T090000Z"], new Date("2026-12-15T17:00:00Z"), false);
    expect(out).toEqual(["RRULE:FREQ=WEEKLY;UNTIL=20261215T165959Z", "RDATE:20261201T090000Z"]);
  });
});
