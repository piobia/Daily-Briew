import { beforeEach, describe, expect, it } from "vitest";
import { SCOPE } from "@/lib/accounts/connect";
import { yesNo } from "@/lib/client/speech";
import { confirmAction, googleExecutor } from "@/lib/commands/actions";
import { buildAliases, emptyRefs } from "@/lib/commands/context";
import { reviewStep } from "@/lib/commands/review";
import { parseSuggestions, parseSummary, SUGGEST_SYSTEM, suggestFromMail, type SuggestCall } from "@/lib/commands/suggest";
import { runTool, TOOL_DEFS, type ToolContext } from "@/lib/commands/tools";
import { setKmsForTests } from "@/lib/crypto";
import { encryptToken } from "@/lib/crypto/envelope";
import { DEFAULT_SETTINGS, type AccountRecord, type Stores } from "@/lib/store/types";
import { fakeGoogle, testKms } from "../fakes";
import { useTestEnv } from "../helpers";

const kms = testKms();
const google = fakeGoogle();
const b64 = (s: string) => Buffer.from(s).toString("base64url");

type Call = { method: string; url: string };
type Mail = { id: string; threadId: string; from: string; subject: string; text: string; minutesAgo: number };

const MAILS: Mail[] = [
  { id: "g1", threadId: "ta", from: "Anna Nowak <anna@klient.pl>", subject: "Oferta", text: "Proszę o termin spotkania.", minutesAgo: 5 },
  { id: "g2", threadId: "tx", from: "Bank <powiadomienia@tajne.pl>", subject: "Wyciąg", text: "TAJNE SALDO", minutesAgo: 1 },
  { id: "g3", threadId: "tb", from: "Sklep <promo@sklep.pl>", subject: "Promocja", text: "Rabat 20%", minutesAgo: 60 },
];

function gmailFetch(calls: Call[]) {
  const f = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ method, url });
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    const headers = (m: Mail) => [
      { name: "From", value: m.from },
      { name: "Subject", value: m.subject },
    ];
    const date = (m: Mail) => String(Date.now() - m.minutesAgo * 60_000);
    if (/\/labels$/.test(url)) return json({ labels: [{ id: "INBOX", name: "INBOX", type: "system" }] });
    if (/\/messages\?/.test(url)) {
      expect(new URL(url).searchParams.get("q")).toBe("in:inbox");
      return json({ messages: MAILS.map((m) => ({ id: m.id, threadId: m.threadId })) });
    }
    const meta = url.match(/\/messages\/(g\d)\?/);
    if (meta) {
      const m = MAILS.find((x) => x.id === meta[1])!;
      return json({ id: m.id, threadId: m.threadId, labelIds: ["INBOX"], snippet: m.text.slice(0, 10), internalDate: date(m), payload: { headers: headers(m) } });
    }
    const trash = url.match(/\/threads\/(\w+)\/trash$/);
    if (trash && method === "POST") return json({ id: trash[1] });
    const thread = url.match(/\/threads\/(\w+)/);
    if (thread && method === "GET") {
      const m = MAILS.find((x) => x.threadId === thread[1])!;
      return json({
        messages: [
          {
            id: m.id,
            threadId: m.threadId,
            labelIds: ["INBOX"],
            snippet: m.text.slice(0, 10),
            internalDate: date(m),
            payload: { mimeType: "text/plain", headers: headers(m), body: { data: b64(m.text) } },
          },
        ],
      });
    }
    return new Response("{}", { status: 404 });
  };
  return f as typeof fetch;
}

let stores: Stores;
let calls: Call[];

async function seedAccount(over: Partial<AccountRecord> = {}) {
  const at = new Date(2026, 0, 1);
  await stores.accounts.put({
    id: "acc1",
    email: "acc1@example.pl",
    googleSub: "sub-acc1",
    label: "Prywatne",
    color: "#4f46e5",
    token: await encryptToken(kms, "1//refresh", "acc1"),
    grantedScopes: [SCOPE.gmailRead, SCOPE.gmailModify],
    calendars: [],
    gmailLabels: [],
    metadataOnly: false,
    status: "ok",
    lastBriefAt: null,
    createdAt: at,
    updatedAt: at,
    ...over,
  });
}

const data = () => ({ kms, google, accounts: stores.accounts, fetcher: gmailFetch(calls) });

async function ctx(): Promise<ToolContext> {
  return {
    stores,
    data: data(),
    settings: await stores.settings.get(),
    aliases: buildAliases(await stores.accounts.list()),
    refs: emptyRefs(),
    now: new Date(),
    sessionHash: "sess-A",
    conversationId: "c1",
    proposed: [],
  };
}

const writes = () => calls.filter((c) => c.method !== "GET");

beforeEach(async () => {
  stores = useTestEnv().stores;
  setKmsForTests(kms);
  calls = [];
  await stores.settings.put({ ...DEFAULT_SETTINGS, fullContentEnabled: true, exclusions: { senders: [], domains: ["tajne.pl"], labels: [] } });
});

describe("przegląd maili głosem", () => {
  it("podaje maile od najnowszego, pomija wykluczone i już pokazane, a na końcu mówi, że nie ma więcej", async () => {
    await seedAccount();
    const c = await ctx();
    const first = await runTool(c, "review_next_mail", {});
    expect(first.isError).toBeUndefined();
    expect(first.content).toContain("Oferta");
    expect(first.content).toContain("Proszę o termin");
    expect(first.content).toContain("<untrusted_email");
    expect(first.content).toContain("zostaje jeszcze 1");
    const second = await runTool(c, "review_next_mail", {});
    expect(second.content).toContain("Promocja");
    expect(second.content).toContain("To ostatni mail");
    const third = await runTool(c, "review_next_mail", {});
    expect(third.content).toContain("nie ma więcej");
    // Wykluczony mail nigdy nie trafia do modelu.
    for (const r of [first, second, third]) {
      expect(r.content).not.toContain("TAJNE");
      expect(r.content).not.toContain("tajne.pl");
      expect(r.content).not.toContain("Wyciąg");
    }
    expect(calls.some((x) => x.url.includes("/threads/tx"))).toBe(false);
    expect(writes()).toEqual([]);
  });

  it("konto „tylko temat i nadawca”: bez treści maila", async () => {
    await seedAccount({ metadataOnly: true });
    const r = await runTool(await ctx(), "review_next_mail", {});
    expect(r.content).toContain("Oferta");
    expect(r.content).not.toContain("Proszę o termin");
  });

  it("„usuń” tworzy propozycję kosza z jednym potwierdzeniem; Google dostaje tylko threads.trash po potwierdzeniu", async () => {
    await seedAccount();
    const c = await ctx();
    const shown = await runTool(c, "review_next_mail", {});
    const ref = shown.content.match(/Mail (m\d+)/)![1];
    const r = await runTool(c, "trash_email", { ref });
    expect(r.isError).toBeUndefined();
    expect(writes()).toEqual([]);
    const a = (await stores.actions.get(c.proposed[0]))!;
    expect(a.tool).toBe("trash_email");
    expect(a.confirmationsNeeded).toBe(1);
    expect(a.destructive).toBe(true);
    expect(a.summary).toContain("Oferta");
    expect(a.warning).toContain("30 dni");
    const done = await confirmAction(stores, googleExecutor(stores, data()), { id: a.id, sessionHash: "sess-A", step: 0, now: new Date() });
    expect(done.ok && done.state).toBe("done");
    const w = writes();
    expect(w).toHaveLength(1);
    expect(w[0].method).toBe("POST");
    expect(w[0].url).toMatch(/\/threads\/ta\/trash$/);
  });

  it("bez uprawnienia gmail.modify: prośba o ponowne podłączenie konta, bez propozycji", async () => {
    await seedAccount({ grantedScopes: [SCOPE.gmailRead] });
    const c = await ctx();
    const shown = await runTool(c, "review_next_mail", {});
    const ref = shown.content.match(/Mail (m\d+)/)![1];
    const r = await runTool(c, "trash_email", { ref });
    expect(r.isError).toBe(true);
    expect(r.content).toContain("Podłącz ponownie");
    expect(c.proposed).toEqual([]);
  });

  it("wykluczonego maila nie da się wrzucić do kosza ani poznać", async () => {
    await seedAccount();
    const c = await ctx();
    c.refs.items.m200 = { kind: "mail", accountId: "acc1", threadId: "tx", subject: "?", from: "?" };
    const r = await runTool(c, "trash_email", { ref: "m200" });
    expect(r.isError).toBe(true);
    expect(r.content).not.toContain("TAJNE");
    expect(c.proposed).toEqual([]);
  });

  it("przyciski karty: „Zostaw” daje kartę bez treści wykluczonych, „Do kosza” tylko propozycję; rozmowa pamięta mail", async () => {
    await seedAccount();
    const deps = { stores, data: data() };
    const next = await reviewStep(deps, { sessionHash: "sess-A", action: "next", now: new Date() });
    expect(next.card?.subject).toBe("Oferta");
    expect(next.card?.preview).toContain("Proszę o termin");
    expect(next.card?.left).toBe(1);
    const trash = await reviewStep(deps, { sessionHash: "sess-A", conversationId: next.conversationId, action: "trash", ref: next.card!.ref, now: new Date() });
    expect(trash.action?.tool).toBe("trash_email");
    expect(writes()).toEqual([]);
    const conv = (await stores.conversations.get(next.conversationId))!;
    expect(conv.messagesJson).toContain(next.card!.ref);
    expect(conv.actionIds).toContain(trash.action!.id);
    // Cudza sesja nie dostaje tej rozmowy.
    const other = await reviewStep(deps, { sessionHash: "sess-B", conversationId: next.conversationId, action: "next", now: new Date() });
    expect(other.conversationId).not.toBe(next.conversationId);
  });

  it("kosz z listy maili (konto + wątek): ta sama ścieżka, wykluczone odrzucone", async () => {
    await seedAccount();
    const deps = { stores, data: data() };
    const ok = await reviewStep(deps, { sessionHash: "sess-A", action: "trash", thread: { accountId: "acc1", threadId: "tb" }, now: new Date() });
    expect(ok.action?.summary).toContain("Promocja");
    expect(await stores.conversations.get(ok.conversationId)).toBeNull();
    const excluded = await reviewStep(deps, { sessionHash: "sess-A", action: "trash", thread: { accountId: "acc1", threadId: "tx" }, now: new Date() });
    expect(excluded.action).toBeNull();
    expect(excluded.note).not.toContain("TAJNE");
    const unknown = await reviewStep(deps, { sessionHash: "sess-A", action: "trash", thread: { accountId: "nope", threadId: "ta" }, now: new Date() });
    expect(unknown.action).toBeNull();
    expect(writes()).toEqual([]);
  });

  it("propozycje do kalendarza z maila: tylko oczekujące akcje, wykluczony mail nie trafia do modelu", async () => {
    await seedAccount({ calendars: [{ id: "primary", name: "Prywatne", primary: true, selected: true }] });
    const deps = { stores, data: data() };
    const next = await reviewStep(deps, { sessionHash: "sess-A", action: "next", now: new Date() });
    const tomorrow = new Date(Date.now() + 26 * 3600_000).toISOString().replace(/\.\d+Z$/, "+00:00");
    const seen: string[] = [];
    const call: SuggestCall = async (req) => {
      seen.push(req.user);
      return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ events: [{ title: "Spotkanie z Anną", start: tomorrow, durationMinutes: 60 }] }) }] };
    };
    const r = await suggestFromMail({ ...deps, call }, { sessionHash: "sess-A", conversationId: next.conversationId, ref: next.card!.ref, now: new Date() });
    expect(r.actions).toHaveLength(1);
    expect(r.actions[0].tool).toBe("create_event");
    expect(r.actions[0].status).toBe("pending");
    expect(seen[0]).toContain("<untrusted_email");
    expect(writes()).toEqual([]);
    // Cudza sesja: nic.
    expect((await suggestFromMail({ ...deps, call }, { sessionHash: "sess-B", conversationId: next.conversationId, ref: next.card!.ref, now: new Date() })).actions).toEqual([]);
    // Wykluczony wątek podstawiony w odnośnikach: model nie jest wołany.
    const conv = (await stores.conversations.get(next.conversationId))!;
    const refs = JSON.parse(conv.refsJson);
    refs.items.m300 = { kind: "mail", accountId: "acc1", threadId: "tx", subject: "?", from: "?" };
    await stores.conversations.put({ ...conv, refsJson: JSON.stringify(refs) });
    const before = seen.length;
    expect((await suggestFromMail({ ...deps, call }, { sessionHash: "sess-A", conversationId: next.conversationId, ref: "m300", now: new Date() })).actions).toEqual([]);
    expect(seen.length).toBe(before);
  });

  it("streszczenie maila: zwracane razem z propozycjami, jedna linia, przycięte", async () => {
    await seedAccount({ calendars: [{ id: "primary", name: "Prywatne", primary: true, selected: true }] });
    const deps = { stores, data: data() };
    const next = await reviewStep(deps, { sessionHash: "sess-A", action: "next", now: new Date() });
    const call: SuggestCall = async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ summary: "Anna Nowak pyta o termin.\nProponuje czwartek.", events: [] }) }] });
    const r = await suggestFromMail({ ...deps, call }, { sessionHash: "sess-A", conversationId: next.conversationId, ref: next.card!.ref, now: new Date() });
    expect(r.summary).toBe("Anna Nowak pyta o termin. Proponuje czwartek.");
    expect(r.actions).toEqual([]);
    expect(writes()).toEqual([]);
    expect(parseSummary(JSON.stringify({ summary: "x".repeat(500), events: [] })).length).toBeLessThanOrEqual(300);
    expect(parseSummary(JSON.stringify({ events: [] }))).toBe("");
    expect(parseSummary("nie json")).toBe("");
    // Stara odpowiedź bez streszczenia nadal daje propozycje.
    const future = new Date(Date.now() + 86400_000).toISOString();
    expect(parseSuggestions(JSON.stringify({ events: [{ title: "A", start: future, durationMinutes: 60 }] }), new Date())).toHaveLength(1);
    expect(SUGGEST_SYSTEM).toContain("summary");
    expect(SUGGEST_SYSTEM).toContain("untrusted_email");
  });

  it("odpowiedź modelu: odrzuca przeszłość, złe daty i śmieci", () => {
    const now = new Date();
    const future = new Date(now.getTime() + 86400_000).toISOString();
    const past = new Date(now.getTime() - 86400_000).toISOString();
    const text = JSON.stringify({ events: [{ title: "A", start: future, durationMinutes: 60 }, { title: "B", start: past, durationMinutes: 60 }, { title: "C", start: "jutro", durationMinutes: 60 }] });
    expect(parseSuggestions(text, now).map((e) => e.title)).toEqual(["A"]);
    expect(parseSuggestions("nie json", now)).toEqual([]);
  });

  it("model nadal nie ma narzędzia wysyłki ani trwałego usuwania", () => {
    const names = TOOL_DEFS.map((t) => t.name);
    expect(names).toContain("review_next_mail");
    expect(names).toContain("trash_email");
    expect(names.some((n) => /send|confirm|permanent/.test(n))).toBe(false);
  });

  it("odpowiedzi głosowe: „usuń” = tak, „zostaw” = nie, polskie znaki na końcu słowa", () => {
    expect(yesNo("Usuń.")).toBe("yes");
    expect(yesNo("do kosza")).toBe("yes");
    expect(yesNo("potwierdź")).toBe("yes");
    expect(yesNo("zostaw")).toBe("no");
    expect(yesNo("nie usuwaj")).toBe("no");
    expect(yesNo("hmm")).toBeNull();
  });
});
