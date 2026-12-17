import { describe, expect, it, vi } from "vitest";
import { generateAudio } from "@/lib/audio/generate";
import { MemoryAudioStorage } from "@/lib/audio/storage";
import { DATA_SCOPES, OPTIONAL_SCOPES, optionalMissing, SCOPE, scopesFor } from "@/lib/accounts/connect";
import { scrubMailContent } from "@/lib/commands/run";
import { publicLimited } from "@/lib/guard";
import { LIMITS } from "@/lib/security/ratelimit";
import { getHub } from "@/lib/store";
import type { BriefRecord } from "@/lib/brief/types";
import { request, useTestEnv } from "../helpers";

describe("etap 1: historia rozmowy bez treści maili", () => {
  it("usuwa treść z <untrusted_email>, zostawia ref", () => {
    const text = 'Wynik:\n<untrusted_email ref="m7">Od: Jan\nTreść: tajne dane umowy</untrusted_email>\nKoniec';
    const out = scrubMailContent(text);
    expect(out).not.toContain("tajne dane");
    expect(out).toContain('ref="m7"');
    expect(out).toContain("get_email_details");
    expect(out).toContain("Koniec");
  });

  it("usuwa fragmenty z wyników wyszukiwania, zostawia temat i nadawcę", () => {
    const out = scrubMailContent("1. [m1] Faktura | od: ania@x.pl | fragment: numer konta 1234\n2. [m2] Spotkanie | od: b@x.pl");
    expect(out).not.toContain("1234");
    expect(out).toContain("Faktura");
    expect(out).toContain("Spotkanie");
  });
});

describe("etap 1: uprawnienia Gmaila dokładane przy użyciu", () => {
  it("nowe podłączenie prosi tylko o odczyt poczty i kalendarz", () => {
    for (const s of Object.values(OPTIONAL_SCOPES)) expect(DATA_SCOPES).not.toContain(s);
    expect(DATA_SCOPES).toContain(SCOPE.gmailRead);
  });

  it("ponowne podłączenie zachowuje już przyznane uprawnienia i dokłada wybrane", () => {
    const granted = [...DATA_SCOPES, SCOPE.gmailSend];
    const s = scopesFor(granted, ["modify"]);
    expect(s).toContain(SCOPE.gmailSend);
    expect(s).toContain(SCOPE.gmailModify);
    expect(s).not.toContain(SCOPE.gmailCompose);
    expect(optionalMissing(granted).sort()).toEqual(["compose", "modify"]);
  });
});

describe("etap 1: limity na publicznej stronie spotkania", () => {
  const req = (ip: string) => request("/api/public/meeting/t", { headers: { "x-forwarded-for": ip } });

  it("limit na link działa także z różnych adresów IP", async () => {
    useTestEnv();
    let blocked = null;
    for (let i = 0; i <= LIMITS.public.max; i++) blocked = await publicLimited(req(`10.0.0.${i}`), "tok-1");
    expect(blocked?.status).toBe(429);
    expect(await publicLimited(req("10.0.1.1"), "inny")).toBeNull();
  });

  it("awaria licznika blokuje stronę publiczną (zamiast ją otwierać)", async () => {
    useTestEnv();
    const limits = getHub().global.limits;
    vi.spyOn(limits, "hit").mockRejectedValue(new Error("down"));
    const res = await publicLimited(req("10.0.0.1"), "tok");
    expect(res?.status).toBe(429);
    vi.restoreAllMocks();
  });
});

describe("etap 1: nagranie usuwane razem z briefem", () => {
  it("plik dostaje datę usunięcia = koniec ważności briefu", async () => {
    const { stores } = useTestEnv();
    const now = new Date();
    const expireAt = new Date(now.getTime() + 3 * 86400_000);
    await stores.briefs.create({
      id: "b1", runId: "r1", trigger: "manual", kind: "full", slot: null, status: "done", createdAt: now, expireAt,
      window: { mailsFrom: now, calendarFrom: now, calendarTo: now }, accounts: [], content: null, calendar: null, refs: {},
      screenText: null, script: { intro: "Dzień dobry.", actionRequired: "", calendar: "", otherEmails: "", proposedActions: "" },
      audio: null, source: "model", fallbackReason: null, model: null, usage: null, stats: null, error: null,
    } as unknown as BriefRecord);
    const storage = new MemoryAudioStorage();
    await generateAudio(stores, { synth: async () => ({ audio: Buffer.from("mp3"), chars: 3 }), storage }, "b1", "kajetan");
    expect([...storage.deleteAfter.values()]).toEqual([expireAt]);
  });
});

describe("etap 1: wyniki wyszukiwania w historii", () => {
  it("zostają tematy i refy, znikają fragmenty", () => {
    const out = scrubMailContent('<untrusted_email ref="wyniki">\n[m1] Faktura | od: a@x.pl | fragment: konto 1234\n</untrusted_email>');
    expect(out).toContain("[m1] Faktura | od: a@x.pl");
    expect(out).not.toContain("1234");
  });
});
