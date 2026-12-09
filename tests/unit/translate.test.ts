import { afterEach, describe, expect, it } from "vitest";
import { speechifySynth } from "@/lib/audio/speechify";
import { MemoryAudioStorage } from "@/lib/audio/storage";
import { applyStrings, collectStrings, translateBrief, type TranslateCall } from "@/lib/brief/translate";
import type { BriefContent, BriefRecord, Script } from "@/lib/brief/types";
import { setBriefDepsForTests } from "@/lib/deps";
import { apiRequest, fullSession, useTestEnv } from "../helpers";

const translateRoute = await import("@/app/api/briefs/[id]/translate/route");
const audioRoute = await import("@/app/api/briefs/[id]/audio/route");
const partRoute = await import("@/app/api/briefs/[id]/audio/[part]/route");

afterEach(() => setBriefDepsForTests({}));

const content: BriefContent = {
  version: 1,
  headline: "Dziś dwa spotkania.",
  actionRequired: [{ ref: "m1", accountId: "a", from: "Anna", ask: "Prosi o ofertę.", deadline: { date: null, text: "do piątku" }, vip: false }],
  calendarNotes: [{ eventRef: "e1", note: "Weź laptopa." }],
  otherEmails: [{ group: "Faktury", items: [{ ref: "m2", accountId: "a", summary: "Faktura za prąd." }] }],
  proposedActions: [{ kind: "reply_draft", description: "Odpowiedz Annie.", sourceRef: "m1", suggestedCommand: "odpowiedz Annie" }],
};
const script: Script = { intro: "Dzień dobry.", actionRequired: "Anna prosi o ofertę.", calendar: "", otherEmails: "Faktura.", proposedActions: "Odpowiedz Annie." };

/** Tłumacz na niby: dopisuje „EN:” do każdego napisu i zapisuje, co dostał. */
function fakeTranslator(seen: string[][] = [], extra = 0): TranslateCall {
  return async ({ user }) => {
    const input = JSON.parse(user) as string[];
    seen.push(input);
    const t = input.map((s) => (s ? `EN:${s}` : ""));
    for (let i = 0; i < extra; i++) t.push("x");
    return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ t }) }] };
  };
}

async function seed(stores: ReturnType<typeof useTestEnv>["stores"], patch: Partial<BriefRecord> = {}) {
  const now = new Date();
  await stores.briefs.create({
    id: "b1", runId: "r1", trigger: "manual", kind: "full", slot: null, status: "done", createdAt: now,
    expireAt: new Date(now.getTime() + 86400_000), window: { mailsFrom: now, calendarFrom: now, calendarTo: now },
    accounts: [], content, calendar: { events: [], shortGaps: [] },
    refs: { m1: { accountId: "a", threadId: "t1", subject: "Oferta", from: "Anna <anna@klient.pl>" } },
    screenText: null, script, audio: null, source: "model", fallbackReason: null, model: null, usage: null, stats: null, error: null,
    ...patch,
  } as BriefRecord);
}

describe("wersja angielska briefu", () => {
  it("napisy wracają na swoje miejsca; nazwy, odnośniki i polecenia zostają", () => {
    const strings = collectStrings(content, script);
    const { content: c, script: s } = applyStrings(content, script, strings.map((x) => `EN:${x}`));
    expect(c.headline).toBe("EN:Dziś dwa spotkania.");
    expect(c.actionRequired[0]).toMatchObject({ ask: "EN:Prosi o ofertę.", from: "Anna", ref: "m1", deadline: { text: "EN:do piątku" } });
    expect(c.otherEmails[0].items[0].summary).toBe("EN:Faktura za prąd.");
    expect(c.proposedActions[0].suggestedCommand).toBe("odpowiedz Annie");
    expect(s.intro).toBe("EN:Dzień dobry.");
    expect(content.headline).toBe("Dziś dwa spotkania.");
  });

  it("do Claude idą tylko teksty briefu, bez adresów i tematów maili", async () => {
    const { stores } = useTestEnv();
    await seed(stores);
    const seen: string[][] = [];
    await translateBrief(fakeTranslator(seen), "claude-sonnet-5-5", (await stores.briefs.get("b1"))!);
    const sent = JSON.stringify(seen);
    expect(sent).not.toContain("anna@klient.pl");
    expect(sent).not.toContain("Oferta\"");
    expect(sent).not.toContain("t1");
  });

  it("zła liczba napisów = błąd, nie pomieszane tłumaczenie", async () => {
    const { stores } = useTestEnv();
    await seed(stores);
    await expect(translateBrief(fakeTranslator([], 1), "m", (await stores.briefs.get("b1"))!)).rejects.toThrow("length-mismatch");
  });

  it("„Przetłumacz” zapisuje wersję EN raz; drugie naciśnięcie nie woła Claude ponownie", async () => {
    const { cfg, stores } = useTestEnv();
    await seed(stores);
    const seen: string[][] = [];
    setBriefDepsForTests({ translate: fakeTranslator(seen) });
    const s = await fullSession(stores, cfg);
    const c = { params: Promise.resolve({ id: "b1" }) };
    const r = await translateRoute.POST(apiRequest("/api/briefs/b1/translate", s, "POST"), c);
    expect(r.status).toBe(200);
    expect((await r.json()).en).toMatchObject({ status: "ready", content: { headline: "EN:Dziś dwa spotkania." } });
    await translateRoute.POST(apiRequest("/api/briefs/b1/translate", s, "POST"), { params: Promise.resolve({ id: "b1" }) });
    expect(seen).toHaveLength(1);
    expect((await stores.briefs.get("b1"))!.content!.headline).toBe("Dziś dwa spotkania.");
  });

  it("bez CSRF 403, bez klucza Claude 409", async () => {
    const { cfg, stores } = useTestEnv();
    await seed(stores);
    const s = await fullSession(stores, cfg);
    setBriefDepsForTests({ translate: fakeTranslator() });
    expect((await translateRoute.POST(apiRequest("/api/briefs/b1/translate", { ...s, csrf: "zly" }, "POST"), { params: Promise.resolve({ id: "b1" }) })).status).toBe(403);
    setBriefDepsForTests({ translate: null });
    expect((await translateRoute.POST(apiRequest("/api/briefs/b1/translate", s, "POST"), { params: Promise.resolve({ id: "b1" }) })).status).toBe(409);
  });

  it("nagranie EN: angielski głos i język, osobne pliki, polskie nagranie nietknięte", async () => {
    const { cfg, stores } = useTestEnv();
    await seed(stores, { audio: { status: "ready", voiceId: "kajetan", parts: [{ section: "intro", bytes: 1 }], chars: 1, error: null, updatedAt: new Date() } });
    const s = await fullSession(stores, cfg);
    setBriefDepsForTests({ translate: fakeTranslator() });
    await translateRoute.POST(apiRequest("/api/briefs/b1/translate", s, "POST"), { params: Promise.resolve({ id: "b1" }) });
    const storage = new MemoryAudioStorage();
    const calls: { voice: string; lang?: string }[] = [];
    setBriefDepsForTests({ audio: { synth: async (t, voice, lang) => (calls.push({ voice, lang }), { audio: Buffer.from(t), chars: t.length }), storage } });
    const res = await audioRoute.POST(apiRequest("/api/briefs/b1/audio?lang=en", s, "POST"), { params: Promise.resolve({ id: "b1" }) });
    expect(res.status).toBe(200);
    expect(calls.every((c) => c.voice === "george" && c.lang === "en")).toBe(true);
    expect([...storage.files.keys()].every((k) => k.startsWith("b1/en-"))).toBe(true);
    const b = (await stores.briefs.get("b1"))!;
    expect(b.en!.audio!.status).toBe("ready");
    expect(b.audio!.voiceId).toBe("kajetan");
    const part = await partRoute.GET(apiRequest("/api/briefs/b1/audio/0?lang=en", s), { params: Promise.resolve({ id: "b1", part: "0" }) });
    expect(part.status).toBe(200);
    expect(await part.text()).toContain("EN:");
  });

  it("Speechify dostaje en-US dla wersji angielskiej", async () => {
    let body = "";
    const synth = speechifySynth("k", "https://x", (async (_u: string, init: RequestInit) => ((body = String(init.body)), new Response(JSON.stringify({ audio_data: "bXAz" })))) as never);
    await synth("Hello.", "george", "en");
    expect(JSON.parse(body)).toMatchObject({ voice_id: "george", language: "en-US" });
  });
});
