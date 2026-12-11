import { afterEach, describe, expect, it, vi } from "vitest";
import { scriptChunks, splitText } from "@/lib/audio/chunks";
import { listPolishVoices, SpeechError, speechifySynth } from "@/lib/audio/speechify";
import { MemoryAudioStorage, parseRange } from "@/lib/audio/storage";
import type { BriefRecord } from "@/lib/brief/types";
import { setBriefDepsForTests } from "@/lib/deps";
import { hashSessionId } from "@/lib/session";
import { apiRequest, fullSession, ORIGIN, request, useTestEnv } from "../helpers";

// Weryfikację podpisu WebAuthn podmieniamy: tu sprawdzamy zasady sesji, nie kryptografię biblioteki.
vi.mock("@simplewebauthn/server", async (orig) => ({
  ...(await orig<typeof import("@simplewebauthn/server")>()),
  verifyAuthenticationResponse: vi.fn(async () => ({ verified: true, authenticationInfo: { newCounter: 7 } })),
}));

const partRoute = await import("@/app/api/briefs/[id]/audio/[part]/route");
const rerecordRoute = await import("@/app/api/briefs/[id]/audio/route");
const sampleRoute = await import("@/app/api/audio/sample/route");
const voicesRoute = await import("@/app/api/audio/voices/route");
const settingsRoute = await import("@/app/api/settings/route");
const unlockOptions = await import("@/app/api/auth/passkey/unlock-options/route");
const unlockVerify = await import("@/app/api/auth/passkey/unlock-verify/route");
const briefsRoute = await import("@/app/api/briefs/route");

afterEach(() => setBriefDepsForTests({}));

function okResponse(audio = "bXAz", chars = 12) {
  return new Response(JSON.stringify({ audio_data: audio, audio_format: "mp3", billable_characters_count: chars }), { status: 200 });
}

describe("klient Speechify", () => {
  it("wysyła polski model simba-3.5, mp3 i klucz tylko w nagłówku", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const synth = speechifySynth("sk_test", "https://eu.api.speechify.ai", (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return okResponse();
    }) as never);
    const r = await synth("Dzień dobry.", "kajetan");
    expect(r.audio.toString()).toBe("mp3");
    expect(r.chars).toBe(12);
    expect(calls[0].url).toBe("https://eu.api.speechify.ai/v1/audio/speech");
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe("Bearer sk_test");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ input: "Dzień dobry.", voice_id: "kajetan", audio_format: "mp3", model: "simba-3.5", language: "pl-PL" });
  });

  it("ponawia raz przy 429/5xx, nie ponawia błędów klucza i płatności", async () => {
    let n = 0;
    const flaky = speechifySynth("k", "https://x", (async () => (++n === 1 ? new Response("{}", { status: 503 }) : okResponse())) as never, 1);
    await flaky("a", "v");
    expect(n).toBe(2);

    let m = 0;
    const bad = speechifySynth("k", "https://x", (async () => (m++, new Response("{}", { status: 401 }))) as never, 1);
    await expect(bad("a", "v")).rejects.toMatchObject({ code: "auth" });
    expect(m).toBe(1);

    const pay = speechifySynth("k", "https://x", (async () => new Response("{}", { status: 402 })) as never, 1);
    await expect(pay("a", "v")).rejects.toBeInstanceOf(SpeechError);
  });

  it("lista głosów: tylko poprawne identyfikatory, z kolejnymi stronami", async () => {
    const pages = [
      { voices: [{ id: "kajetan", display_name: "Kajetan", gender: "male" }, { id: "zły id!", display_name: "X" }], has_more: true, next_cursor: "c2" },
      { voices: [{ id: "iga", display_name: "Iga", gender: "female" }], has_more: false },
    ];
    const urls: string[] = [];
    const voices = await listPolishVoices("k", "https://x", (async (u: string) => (urls.push(u), new Response(JSON.stringify(pages[urls.length - 1])))) as never);
    expect(voices.map((v) => v.id)).toEqual(["kajetan", "iga"]);
    expect(urls[0]).toContain("locale=pl");
    expect(urls[1]).toContain("cursor=c2");
  });
});

describe("lista głosów do wyboru", () => {
  it("polecane polskie głosy zawsze na początku, bez duplikatów", async () => {
    const { mergeVoices } = await import("@/lib/audio/speechify");
    const list = mergeVoices([{ id: "iga", name: "Iga", gender: "female" }, { id: "nowy", name: "Nowy", gender: "male" }]);
    expect(list.map((v) => v.id)).toEqual(["kajetan", "iga", "tymon", "jagna", "nowy"]);
  });
});

describe("podział skryptu", () => {
  it("pomija puste sekcje i trzyma kolejność", () => {
    const chunks = scriptChunks({ intro: "Cześć.", actionRequired: "", calendar: "Dziś dwa spotkania.", otherEmails: " ", proposedActions: "Nic." });
    expect(chunks.map((c) => c.section)).toEqual(["intro", "calendar", "proposedActions"]);
  });

  it("długi tekst tnie po zdaniach, a za długie zdanie po spacjach", () => {
    const text = Array.from({ length: 60 }, (_, i) => `Zdanie numer ${i} jest całkiem zwyczajne.`).join(" ");
    const parts = splitText(text, 200);
    expect(parts.every((p) => p.length <= 200)).toBe(true);
    expect(parts.join(" ")).toBe(text);
    expect(parts.every((p) => p.endsWith("."))).toBe(true);
    const long = "słowo ".repeat(100).trim();
    expect(splitText(long, 50).every((p) => p.length <= 50)).toBe(true);
  });
});

describe("zakresy bajtów", () => {
  it.each([
    [null, null],
    ["bytes=0-9", { start: 0, end: 9 }],
    ["bytes=90-", { start: 90, end: 99 }],
    ["bytes=-10", { start: 90, end: 99 }],
    ["bytes=50-500", { start: 50, end: 99 }],
    ["bytes=100-", "invalid"],
    ["bytes=0-1,5-6", "invalid"],
    ["items=0-1", "invalid"],
  ])("%s", (range, want) => {
    expect(parseRange(range, 100)).toEqual(want);
  });
});

async function seedBrief(stores: ReturnType<typeof useTestEnv>["stores"], patch: Partial<BriefRecord> = {}) {
  const now = new Date();
  const brief = {
    id: "b1",
    runId: "r1",
    trigger: "manual",
    kind: "full",
    slot: null,
    status: "done",
    createdAt: now,
    expireAt: new Date(now.getTime() + 86400_000),
    window: { mailsFrom: now, calendarFrom: now, calendarTo: now },
    accounts: [],
    content: null,
    calendar: null,
    refs: {},
    screenText: null,
    script: { intro: "Dzień dobry.", actionRequired: "", calendar: "Dwa spotkania.", otherEmails: "", proposedActions: "" },
    audio: { status: "ready", voiceId: "kajetan", parts: [{ section: "intro", bytes: 100 }], chars: 12, error: null, updatedAt: now },
    source: "model",
    fallbackReason: null,
    model: null,
    usage: null,
    stats: null,
    error: null,
    ...patch,
  } as BriefRecord;
  await stores.briefs.create(brief);
  return brief;
}

describe("odtwarzanie nagrań", () => {
  const ctx = (id: string, part: string) => ({ params: Promise.resolve({ id, part }) });

  it("zwraca MP3 z obsługą Range tylko w pełnej sesji", async () => {
    const { cfg, stores } = useTestEnv();
    const storage = new MemoryAudioStorage();
    await storage.put("b1/0.mp3", Buffer.alloc(100, 7));
    setBriefDepsForTests({ audio: { synth: async () => ({ audio: Buffer.alloc(0), chars: 0 }), storage } });
    await seedBrief(stores);
    const s = await fullSession(stores, cfg);

    const whole = await partRoute.GET(apiRequest("/api/briefs/b1/audio/0", s), ctx("b1", "0"));
    expect(whole.status).toBe(200);
    expect(whole.headers.get("content-type")).toBe("audio/mpeg");
    expect((await whole.arrayBuffer()).byteLength).toBe(100);

    const req = request("/api/briefs/b1/audio/0", { cookie: s.cookie, headers: { range: "bytes=10-19" } });
    const part = await partRoute.GET(req, ctx("b1", "0"));
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe("bytes 10-19/100");
    expect((await part.arrayBuffer()).byteLength).toBe(10);

    expect((await partRoute.GET(apiRequest("/api/briefs/b1/audio/1", s), ctx("b1", "1"))).status).toBe(404);
    expect((await partRoute.GET(apiRequest("/api/briefs/b1/audio/0", { cookie: "zly", csrf: "x" }), ctx("b1", "0"))).status).toBe(401);
  });

  it("wygasły brief i nagranie nie w stanie „ready”: 404", async () => {
    const { cfg, stores } = useTestEnv();
    const storage = new MemoryAudioStorage();
    await storage.put("b1/0.mp3", Buffer.alloc(10));
    setBriefDepsForTests({ audio: { synth: async () => ({ audio: Buffer.alloc(0), chars: 0 }), storage } });
    await seedBrief(stores, { expireAt: new Date(Date.now() - 1) });
    const s = await fullSession(stores, cfg);
    expect((await partRoute.GET(apiRequest("/api/briefs/b1/audio/0", s), ctx("b1", "0"))).status).toBe(404);
  });

  it("ponowne nagranie zapisuje nowe pliki; bez Speechify 409", async () => {
    const { cfg, stores } = useTestEnv();
    await seedBrief(stores, { audio: { status: "failed", voiceId: "kajetan", parts: [], chars: 0, error: "payment", updatedAt: new Date() } });
    const s = await fullSession(stores, cfg);
    const c = { params: Promise.resolve({ id: "b1" }) };
    setBriefDepsForTests({ audio: null });
    expect((await rerecordRoute.POST(apiRequest("/api/briefs/b1/audio", s, "POST"), c)).status).toBe(409);

    const storage = new MemoryAudioStorage();
    setBriefDepsForTests({ audio: { synth: async (t) => ({ audio: Buffer.from(t), chars: t.length }), storage } });
    const res = await rerecordRoute.POST(apiRequest("/api/briefs/b1/audio", s, "POST"), { params: Promise.resolve({ id: "b1" }) });
    expect(res.status).toBe(200);
    expect((await res.json()).audio).toMatchObject({ status: "ready", parts: [{ section: "intro" }, { section: "calendar" }] });
    expect([...storage.files.keys()].sort()).toEqual(["b1/0.mp3", "b1/1.mp3"]);
  });

  it("próbka i lista głosów bez klucza Speechify", async () => {
    const { cfg, stores } = useTestEnv();
    const s = await fullSession(stores, cfg);
    setBriefDepsForTests({ audio: null });
    expect((await sampleRoute.POST(apiRequest("/api/audio/sample", s, "POST", { voiceId: "kajetan" }))).status).toBe(409);
    expect(await (await voicesRoute.GET(apiRequest("/api/audio/voices", s))).json()).toEqual({ configured: false, voices: [] });
  });

  it("próbka głosu: stałe zdanie, walidacja identyfikatora", async () => {
    const { cfg, stores } = useTestEnv();
    const s = await fullSession(stores, cfg);
    const said: string[] = [];
    setBriefDepsForTests({ audio: { synth: async (t) => (said.push(t), { audio: Buffer.from("mp3"), chars: 1 }), storage: new MemoryAudioStorage() } });
    expect((await sampleRoute.POST(apiRequest("/api/audio/sample", s, "POST", { voiceId: "../etc" }))).status).toBe(400);
    const ok = await sampleRoute.POST(apiRequest("/api/audio/sample", s, "POST", { voiceId: "iga" }));
    expect(ok.headers.get("content-type")).toBe("audio/mpeg");
    expect(said[0]).toMatch(/^Dzień dobry/);
  });

  it("ustawienia głosu: zapis i walidacja", async () => {
    const { cfg, stores } = useTestEnv();
    const s = await fullSession(stores, cfg);
    expect((await settingsRoute.PATCH(apiRequest("/api/settings", s, "PATCH", { voiceId: "iga", audioEnabled: false }))).status).toBe(200);
    expect(await stores.settings.get()).toMatchObject({ voiceId: "iga", audioEnabled: false });
    expect((await settingsRoute.PATCH(apiRequest("/api/settings", s, "PATCH", { voiceId: "<x>" }))).status).toBe(400);
  });
});

describe("logowanie samym passkeyem na znanym urządzeniu", () => {
  const passkey = { id: "cred1", publicKey: "AA", counter: 0, transports: [], deviceLabel: "Android", createdAt: new Date(), rpId: new URL(ORIGIN).hostname };
  const sameOrigin = { origin: ORIGIN, "sec-fetch-site": "same-origin", "content-type": "application/json" };
  const cookieOf = (res: Response) => /__session=([^;]+)/.exec(res.headers.get("set-cookie") ?? "")?.[1] ?? "";

  it("bez passkeya 409, z obcej strony 403", async () => {
    const { stores } = useTestEnv();
    expect((await unlockOptions.POST(request("/api/auth/passkey/unlock-options", { method: "POST", headers: sameOrigin }))).status).toBe(409);
    await stores.passkeys.add(passkey);
    const evil = await unlockOptions.POST(request("/api/auth/passkey/unlock-options", { method: "POST", headers: { origin: "https://evil.example" } }));
    expect(evil.status).toBe(403);
  });

  it("odcisk/PIN daje pełną sesję bez Google, a sama sesja wstępna nic nie otwiera", async () => {
    const { stores } = useTestEnv();
    await stores.passkeys.add(passkey);
    const opt = await unlockOptions.POST(request("/api/auth/passkey/unlock-options", { method: "POST", headers: sameOrigin }));
    expect(opt.status).toBe(200);
    const body = await opt.json();
    expect(body.challenge).toBeTruthy();
    // Bez listy kluczy: telefon sam pokazuje swoje passkeye zamiast proponować klucz NFC.
    expect(body.allowCredentials ?? []).toEqual([]);
    const pre = cookieOf(opt);
    expect((await stores.sessions.get(hashSessionId(pre)))?.stage).toBe("pre");
    // Sesja wstępna nie daje dostępu do danych.
    expect((await briefsRoute.GET(request("/api/briefs", { cookie: pre }))).status).toBe(403);

    const evil = await unlockVerify.POST(request("/api/auth/passkey/unlock-verify", { method: "POST", cookie: pre, headers: { origin: "https://evil.example" }, body: JSON.stringify({ response: { id: "cred1" } }) }));
    expect(evil.status).toBe(403);

    const res = await unlockVerify.POST(request("/api/auth/passkey/unlock-verify", { method: "POST", cookie: pre, headers: sameOrigin, body: JSON.stringify({ response: { id: "cred1" } }) }));
    expect(res.status).toBe(200);
    const full = cookieOf(res);
    expect(full).not.toBe(pre);
    expect((await stores.sessions.get(hashSessionId(full)))?.stage).toBe("full");
    expect(await stores.sessions.get(hashSessionId(pre))).toBeNull();
    expect((await briefsRoute.GET(request("/api/briefs", { cookie: full }))).status).toBe(200);
  });

  it("nieznany passkey i sesja logowania Google nie przechodzą tą drogą", async () => {
    const { cfg, stores } = useTestEnv();
    await stores.passkeys.add(passkey);
    const opt = await unlockOptions.POST(request("/api/auth/passkey/unlock-options", { method: "POST", headers: sameOrigin }));
    const pre = cookieOf(opt);
    const unknown = await unlockVerify.POST(request("/api/auth/passkey/unlock-verify", { method: "POST", cookie: pre, headers: sameOrigin, body: JSON.stringify({ response: { id: "obcy" } }) }));
    expect(unknown.status).toBe(400);

    const { startLogin } = await import("@/lib/auth/login-flow");
    const g = await startLogin(stores.sessions, cfg);
    const res = await unlockVerify.POST(request("/api/auth/passkey/unlock-verify", { method: "POST", cookie: g.cookieId, headers: sameOrigin, body: JSON.stringify({ response: { id: "cred1" } }) }));
    expect(res.status).toBe(403);
  });
});
