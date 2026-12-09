import { describe, expect, it } from "vitest";
import { cookieHeader, createSession, hashSessionId, loadSession, rotateSession } from "@/lib/session";
import { MemorySessionStore } from "@/lib/store/memory";
import { testConfig } from "../helpers";

const cfg = testConfig();
const t0 = new Date("2026-12-09T08:00:00Z");
const plus = (ms: number) => new Date(t0.getTime() + ms);

describe("sesja", () => {
  it("w bazie jest tylko skrót identyfikatora", async () => {
    const store = new MemorySessionStore();
    const s = await createSession(store, cfg, { stage: "full", email: "owner@gmail.com" }, t0);
    expect(store.data.has(s.id)).toBe(false);
    expect(store.data.has(hashSessionId(s.id))).toBe(true);
  });

  it("pełna sesja wygasa po 8 godzinach mimo aktywności", async () => {
    const store = new MemorySessionStore();
    const s = await createSession(store, cfg, { stage: "full", email: "a@b.c" }, t0);
    await store.update(s.hash, { lastSeenAt: plus(8 * 3600_000 - 1000) });
    expect(await loadSession(store, cfg, s.id, plus(8 * 3600_000 - 500))).not.toBeNull();
    expect(await loadSession(store, cfg, s.id, plus(8 * 3600_000))).toBeNull();
    expect(store.data.size).toBe(0);
  });

  it("pełna sesja wygasa po 60 minutach bez aktywności", async () => {
    const store = new MemorySessionStore();
    const s = await createSession(store, cfg, { stage: "full", email: "a@b.c" }, t0);
    expect(await loadSession(store, cfg, s.id, plus(59 * 60_000))).not.toBeNull();
    expect(await loadSession(store, cfg, s.id, plus(60 * 60_000))).toBeNull();
  });

  it("sesja przed passkeyem żyje 10 minut", async () => {
    const store = new MemorySessionStore();
    const s = await createSession(store, cfg, { stage: "google", email: "a@b.c" }, t0);
    expect(await loadSession(store, cfg, s.id, plus(9 * 60_000))).not.toBeNull();
    expect(await loadSession(store, cfg, s.id, plus(10 * 60_000))).toBeNull();
  });

  it("rotacja daje nowy identyfikator i usuwa stary", async () => {
    const store = new MemorySessionStore();
    const s = await createSession(store, cfg, { stage: "google", email: "a@b.c" }, t0);
    const next = await rotateSession(store, cfg, s.hash, { stage: "full", email: "a@b.c" }, t0);
    expect(next.id).not.toBe(s.id);
    expect(await store.get(s.hash)).toBeNull();
    expect((await store.get(next.hash))?.stage).toBe("full");
  });

  it("odrzuca śmieciowe wartości ciasteczka", async () => {
    const store = new MemorySessionStore();
    expect(await loadSession(store, cfg, "krótkie", t0)).toBeNull();
    expect(await loadSession(store, cfg, "x".repeat(500), t0)).toBeNull();
  });

  it("ciasteczko ma HttpOnly, Secure, SameSite=Strict", () => {
    const h = cookieHeader("abc", 3600_000);
    expect(h).toBe("__session=abc; Path=/; HttpOnly; SameSite=Strict; Max-Age=3600; Secure");
  });
});
