import { beforeEach, describe, expect, it } from "vitest";
import { actionView, confirmAction, googleExecutor } from "@/lib/commands/actions";
import { calendarStep } from "@/lib/commands/calendar-view";
import { buildAliases, emptyRefs } from "@/lib/commands/context";
import { runTool, type ToolContext } from "@/lib/commands/tools";
import { encryptToken } from "@/lib/crypto/envelope";
import { memoryStores } from "@/lib/store/memory";
import type { AccountRecord, Stores } from "@/lib/store/types";
import { fakeGoogle, testKms } from "../fakes";

const kms = testKms();
const S = "sess";
let stores: Stores;
let writes: { method: string; body: string | null }[];

function fetcher() {
  return (async (_input: string | URL | Request, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    if (method !== "GET") {
      writes.push({ method, body: typeof init?.body === "string" ? init.body : null });
      return json({ id: "n1", summary: "x", start: { dateTime: "2027-01-05T10:00:00Z" }, end: { dateTime: "2027-01-05T11:00:00Z" } });
    }
    return json({ items: [] });
  }) as typeof fetch;
}
const data = () => ({ kms, google: fakeGoogle(), accounts: stores.accounts, fetcher: fetcher() });

beforeEach(async () => {
  stores = memoryStores();
  writes = [];
  const now = new Date();
  const rec: AccountRecord = {
    id: "acc1", email: "piotr@example.pl", googleSub: "s", label: "Prywatne", color: "#e11d48", token: await encryptToken(kms, "1//r", "acc1"), grantedScopes: [],
    calendars: [{ id: "primary", name: "Prywatne", primary: true, selected: true }], gmailLabels: [], metadataOnly: false, status: "ok", lastBriefAt: null, createdAt: now, updatedAt: now,
  };
  await stores.accounts.put(rec);
});

async function ctxFor(conversationId: string): Promise<ToolContext> {
  return { stores, data: data(), settings: await stores.settings.get(), aliases: buildAliases(await stores.accounts.list()), refs: emptyRefs(), now: new Date(), sessionHash: S, conversationId, proposed: [] };
}

describe("propozycje wpisów: zastępowanie i „Edytuj”", () => {
  it("poprawiona propozycja (z gościem) zastępuje starszą; starszej nie da się potwierdzić", async () => {
    await stores.conversations.put({ id: "c", sessionHash: S, messagesJson: "[]", refsJson: "{}", actionIds: [], createdAt: new Date(), updatedAt: new Date(), expireAt: new Date(Date.now() + 3600_000) });
    const c1 = await ctxFor("c");
    await runTool(c1, "create_event", { title: "Termin: wiersz", start: "2027-01-05T09:00:00+01:00", durationMinutes: 30 });
    const first = c1.proposed[0];
    const conv = (await stores.conversations.get("c"))!;
    await stores.conversations.put({ ...conv, actionIds: [first] });
    const c2 = await ctxFor("c");
    await runTool(c2, "create_event", { title: "wiersz", start: "2027-01-05T09:00:00+01:00", durationMinutes: 30, guests: ["m@example.pl"] });
    const second = (await stores.actions.get(c2.proposed[0]))!;
    expect(second.replaces).toEqual([first]);
    expect((await stores.actions.get(first))!.status).toBe("rejected");
    expect(actionView(second, new Date()).draft?.guests).toEqual(["m@example.pl"]);
    const r = await confirmAction(stores, googleExecutor(stores, data()), { id: first, sessionHash: S, step: 0, now: new Date() });
    expect(r.ok).toBe(false);
    expect(writes).toEqual([]);
  });

  it("ten sam tytuł innego dnia i dwa wpisy w jednej komendzie: bez zastępowania", async () => {
    const c = await ctxFor("x");
    await runTool(c, "create_event", { title: "Trening", start: "2027-01-04T18:00:00+01:00" });
    await runTool(c, "create_event", { title: "Trening", start: "2027-01-06T18:00:00+01:00" });
    const recs = await Promise.all(c.proposed.map((id) => stores.actions.get(id)));
    expect(recs.map((r) => r!.status)).toEqual(["pending", "pending"]);
  });

  it("„Edytuj”: nowa propozycja z opisem i zmienioną godziną, stara odrzucona; cudza karta nie", async () => {
    const step = await calendarStep({ stores, data: data() }, { sessionHash: S, now: new Date(), edit: { op: "create", title: "Wiersz", date: "2027-01-05", time: "09:00", minutes: 30 } });
    const old = step.action!;
    expect(old.draft?.title).toBe("Wiersz");
    const edited = await calendarStep(
      { stores, data: data() },
      { sessionHash: S, conversationId: step.conversationId, now: new Date(), edit: { op: "create", title: "Wiersz na czwartek", date: "2027-01-05", time: "10:00", minutes: 45, description: "Klasa 2b", replaces: old.id } },
    );
    expect(edited.action?.replaces).toEqual([old.id]);
    expect(edited.action?.summary).toContain("z opisem");
    expect((await stores.actions.get(old.id))!.status).toBe("rejected");
    // Wykonanie zapisuje opis.
    await confirmAction(stores, googleExecutor(stores, data()), { id: edited.action!.id, sessionHash: S, step: 0, now: new Date() });
    expect(JSON.parse(writes[0].body!).description).toBe("Klasa 2b");
    // Cudza sesja nie zmieni cudzej propozycji.
    const foreign = await calendarStep({ stores, data: data() }, { sessionHash: "inna", now: new Date(), edit: { op: "create", title: "X", date: "2027-01-06", time: "10:00", minutes: 30, replaces: edited.action!.id } });
    expect(foreign.action).toBeNull();
    expect(foreign.note).toContain("nie da się");
  });
});
