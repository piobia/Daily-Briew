import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BriefRecord } from "@/lib/brief/types";
import { setBriefDepsForTests } from "@/lib/deps";
import { briefPayload, plural, sendToAll, subscriptionId, type PushSender } from "@/lib/push";
import { runTick } from "@/lib/schedule/tick";
import type { PushSubscriptionRecord, SlotRecord, Stores } from "@/lib/store/types";
import { QueueUnavailableError } from "@/lib/tasks";
import { zonedTime } from "@/lib/time";
import { apiRequest, fullSession, useTestEnv } from "../helpers";

const slotsRoute = await import("@/app/api/slots/route");
const slotRoute = await import("@/app/api/slots/[id]/route");
const subsRoute = await import("@/app/api/push/subscriptions/route");
const testRoute = await import("@/app/api/push/test/route");
const vapidRoute = await import("@/app/api/push/vapid-key/route");
const { dataDeps } = await import("@/lib/deps");
const { getConfig } = await import("@/lib/config");

const slot = (p: Partial<SlotRecord> = {}): SlotRecord => ({
  id: "rano",
  label: "Poranny",
  time: "07:00",
  days: [1, 2, 3, 4, 5],
  enabled: true,
  type: "full",
  windowHours: 24,
  createdAt: new Date(),
  ...p,
});

const sub = (n: number): PushSubscriptionRecord => ({
  id: `s${n}`,
  endpoint: `https://fcm.googleapis.com/fcm/send/${n}`,
  keys: { p256dh: "BAbc", auth: "xyz" },
  deviceLabel: `Telefon ${n}`,
  createdAt: new Date(),
  lastOkAt: null,
});

// Poniedziałek 1 marca 2027, 6:55 czasu polskiego: slot 7:00 jest w oknie startu.
const monday655 = zonedTime(2027, 3, 1, 6, 55);

describe("polska odmiana liczebników", () => {
  it.each([
    [1, "1 sprawa"],
    [2, "2 sprawy"],
    [4, "4 sprawy"],
    [5, "5 spraw"],
    [12, "12 spraw"],
    [14, "14 spraw"],
    [22, "22 sprawy"],
    [0, "0 spraw"],
  ])("%i", (n, want) => {
    expect(plural(n, "sprawa", "sprawy", "spraw")).toBe(want);
  });
});

describe("treść powiadomienia", () => {
  const brief = {
    id: "b1",
    kind: "full",
    slot: { id: "rano", label: "Poranny", time: "07:00" },
    createdAt: new Date(),
    content: { actionRequired: [{ subject: "Oferta TAJNA" }, {}, {}] },
    calendar: { events: [{ allDay: false, title: "Zarząd" }, { allDay: true }, { allDay: false }, { allDay: false }, { allDay: false }, { allDay: false }] },
  } as unknown as BriefRecord;

  it("tylko godzina i liczby, bez tematów i nazw spotkań", () => {
    const p = briefPayload(brief);
    expect(p.title).toBe("Brief 07:00 gotowy");
    expect(p.body).toBe("3 sprawy do załatwienia, 5 wydarzeń.");
    expect(p.url).toBe("/brief/b1");
    expect(JSON.stringify(p)).not.toMatch(/TAJNA|Zarząd/);
  });

  it("brief kalendarzowy nie liczy spraw", () => {
    expect(briefPayload({ ...brief, kind: "calendar" }).body).toBe("5 wydarzeń.");
  });
});

describe("wysyłka do urządzeń", () => {
  it("usuwa martwe subskrypcje (404/410), zostawia przy innych błędach", async () => {
    const { stores } = useTestEnv();
    for (const n of [1, 2, 3, 4]) await stores.push.put(sub(n));
    const send: PushSender = async (s) => {
      if (s.id === "s2") throw Object.assign(new Error("gone"), { statusCode: 410 });
      if (s.id === "s3") throw Object.assign(new Error("nf"), { statusCode: 404 });
      if (s.id === "s4") throw Object.assign(new Error("busy"), { statusCode: 503 });
    };
    const r = await sendToAll(stores.push, send, { title: "t", body: "b", url: "/", tag: "x", actions: false });
    expect(r).toEqual({ sent: 1, removed: 2 });
    expect((await stores.push.list()).map((s) => s.id).sort()).toEqual(["s1", "s4"]);
    expect((await stores.push.list()).find((s) => s.id === "s1")?.lastOkAt).toBeInstanceOf(Date);
  });
});

describe("tick harmonogramu", () => {
  let stores: Stores;
  beforeEach(() => {
    stores = useTestEnv().stores;
  });
  afterEach(() => setBriefDepsForTests({}));

  const generate = () => ({ stores, data: dataDeps(getConfig(), stores), modelCall: null });

  it("kolejkuje slot raz: drugi tick w tym samym oknie nic nie robi", async () => {
    await stores.slots.put(slot());
    await stores.slots.put(slot({ id: "wyl", enabled: false }));
    const enqueued: string[] = [];
    const enqueue = async ({ runId }: { runId: string }) => void enqueued.push(runId);
    expect(await runTick({ stores, uid: "owner", enqueue, generate, now: monday655 })).toEqual({ due: 1, queued: 1, inline: 0 });
    expect(enqueued).toEqual(["rano_2027-03-01"]);
    const later = new Date(monday655.getTime() + 5 * 60_000);
    expect(await runTick({ stores, uid: "owner", enqueue, generate, now: later })).toEqual({ due: 1, queued: 0, inline: 0 });
    expect(enqueued).toHaveLength(1);
    const run = await stores.runs.get("rano_2027-03-01");
    const brief = await stores.briefs.get(run!.briefId);
    expect(brief?.trigger).toBe("slot");
    expect(brief?.slot).toEqual({ id: "rano", label: "Poranny", time: "07:00" });
  });

  it("poza oknem i w weekend nic nie startuje", async () => {
    await stores.slots.put(slot());
    const enqueue = vi.fn();
    expect((await runTick({ stores, uid: "owner", enqueue, generate, now: zonedTime(2027, 3, 1, 8, 0) })).due).toBe(0);
    expect((await runTick({ stores, uid: "owner", enqueue, generate, now: zonedTime(2027, 3, 6, 6, 55) })).due).toBe(0);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("bez dostępnej kolejki generuje od razu i wysyła powiadomienie", async () => {
    await stores.slots.put(slot());
    await stores.push.put(sub(1));
    const sent: string[] = [];
    const enqueue = async () => {
      throw new QueueUnavailableError(403);
    };
    const genDeps = () => ({ ...generate(), push: async (_s: PushSubscriptionRecord, payload: string) => void sent.push(payload) });
    const r = await runTick({ stores, uid: "owner", enqueue, generate: genDeps, now: monday655 });
    expect(r).toEqual({ due: 1, queued: 0, inline: 1 });
    const run = await stores.runs.get("rano_2027-03-01");
    expect(run?.status).toBe("done");
    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0]).title).toBe("Brief 07:00 gotowy");
  });

  it("inny błąd kolejki nie generuje dwa razy (Cloud Tasks może i tak dostarczyć)", async () => {
    await stores.slots.put(slot());
    const enqueue = async () => {
      throw new Error("timeout");
    };
    expect(await runTick({ stores, uid: "owner", enqueue, generate, now: monday655 })).toEqual({ due: 1, queued: 0, inline: 0 });
  });
});

describe("API harmonogramu", () => {
  it("dodaje, zmienia, waliduje i usuwa sloty", async () => {
    const { cfg, stores } = useTestEnv();
    const s = await fullSession(stores, cfg);
    const body = { label: "Poranny", time: "07:00", days: [5, 1, 1], enabled: true, type: "full", windowHours: 24 };

    const created = await slotsRoute.POST(apiRequest("/api/slots", s, "POST", body));
    expect(created.status).toBe(201);
    const { slot: made } = await created.json();
    expect(made.days).toEqual([1, 5]);

    for (const bad of [{ ...body, time: "25:00" }, { ...body, days: [] }, { ...body, days: [8] }, { ...body, label: "" }, { ...body, type: "inny" }, { ...body, windowHours: 100 }]) {
      expect((await slotsRoute.POST(apiRequest("/api/slots", s, "POST", bad))).status).toBe(400);
    }

    const ctx = { params: Promise.resolve({ id: made.id }) };
    const patched = await slotRoute.PATCH(apiRequest(`/api/slots/${made.id}`, s, "PATCH", { enabled: false }), ctx);
    expect(patched.status).toBe(200);
    expect((await stores.slots.get(made.id))?.enabled).toBe(false);
    expect((await stores.slots.get(made.id))?.time).toBe("07:00");

    const list = await slotsRoute.GET(apiRequest("/api/slots", s));
    expect((await list.json()).slots).toHaveLength(1);

    expect((await slotRoute.DELETE(apiRequest(`/api/slots/${made.id}`, s, "DELETE"), ctx)).status).toBe(200);
    expect(await stores.slots.list()).toHaveLength(0);
  });

  it("limit 10 slotów", async () => {
    const { cfg, stores } = useTestEnv();
    const s = await fullSession(stores, cfg);
    for (let i = 0; i < 10; i++) await stores.slots.put(slot({ id: `s${i}` }));
    const body = { label: "Jedenasty", time: "07:00", days: [1], enabled: true, type: "full", windowHours: 24 };
    expect((await slotsRoute.POST(apiRequest("/api/slots", s, "POST", body))).status).toBe(400);
  });

  it("bez sesji: 401", async () => {
    useTestEnv();
    const res = await slotsRoute.GET(apiRequest("/api/slots", { cookie: "zly", csrf: "x" }));
    expect(res.status).toBe(401);
  });
});

describe("API powiadomień", () => {
  afterEach(() => setBriefDepsForTests({}));

  it("zapisuje tylko adresy https i usuwa po endpoincie", async () => {
    const { cfg, stores } = useTestEnv();
    const s = await fullSession(stores, cfg);
    const good = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: { p256dh: "BNc-x_1", auth: "a_b-c" }, deviceLabel: "Pixel" };
    expect((await subsRoute.POST(apiRequest("/api/push/subscriptions", s, "POST", { ...good, endpoint: "http://evil.example/x" }))).status).toBe(400);
    expect((await subsRoute.POST(apiRequest("/api/push/subscriptions", s, "POST", { ...good, keys: { p256dh: "<script>", auth: "a" } }))).status).toBe(400);
    expect((await subsRoute.POST(apiRequest("/api/push/subscriptions", s, "POST", good))).status).toBe(201);
    // Ponowne włączenie na tym samym urządzeniu nie dubluje wpisu.
    await subsRoute.POST(apiRequest("/api/push/subscriptions", s, "POST", good));
    const list = await (await subsRoute.GET(apiRequest("/api/push/subscriptions", s))).json();
    expect(list.subscriptions).toEqual([expect.objectContaining({ id: subscriptionId(good.endpoint), deviceLabel: "Pixel" })]);
    expect(JSON.stringify(list)).not.toContain("fcm.googleapis.com");
    await subsRoute.DELETE(apiRequest("/api/push/subscriptions", s, "DELETE", { endpoint: good.endpoint }));
    expect(await stores.push.list()).toHaveLength(0);
  });

  it("bez kluczy VAPID: klucz publiczny null, test zwraca 409", async () => {
    const { cfg, stores } = useTestEnv();
    const s = await fullSession(stores, cfg);
    setBriefDepsForTests({ push: null });
    expect((await (await vapidRoute.GET(apiRequest("/api/push/vapid-key", s))).json()).publicKey).toBeNull();
    expect((await testRoute.POST(apiRequest("/api/push/test", s, "POST"))).status).toBe(409);
  });

  it("test wysyła na zapisane urządzenia", async () => {
    const { cfg, stores } = useTestEnv();
    const s = await fullSession(stores, cfg);
    await stores.push.put(sub(1));
    const sent: string[] = [];
    setBriefDepsForTests({ push: async (_s, p) => void sent.push(p) });
    const res = await testRoute.POST(apiRequest("/api/push/test", s, "POST"));
    expect(await res.json()).toEqual({ sent: 1, removed: 0 });
    expect(JSON.parse(sent[0]).body).toBe("Powiadomienia działają.");
  });
});
