import { beforeEach, describe, expect, it } from "vitest";
import { buildAliases, emptyRefs } from "@/lib/commands/context";
import {
  COMMAND_TOOLS,
  DRIVE_NOTE,
  runCommand,
  storableHistory,
  WEB_SEARCH,
  type CommandModelCall,
  type CommandModelResponse,
  type Message,
} from "@/lib/commands/run";
import { runTool, type ToolContext } from "@/lib/commands/tools";
import { encryptToken } from "@/lib/crypto/envelope";
import type { Stores } from "@/lib/store/types";
import { fakeGoogle, testKms } from "../fakes";
import { apiRequest, fullSession, useTestEnv } from "../helpers";

const settingsRoute = await import("@/app/api/settings/route");

const kms = testKms();
const google = fakeGoogle();
const b64 = (s: string) => Buffer.from(s).toString("base64url");

type Mail = { id: string; from: string; subject: string; text: string };
const MAILS: Mail[] = [
  {
    id: "a1",
    from: "Anna Nowak <anna@klient.pl>",
    subject: "Umowa najmu",
    text: "Przesyłam umowę do podpisu.",
  },
  {
    id: "x1",
    from: "Bank <info@tajne.pl>",
    subject: "Umowa kredytu",
    text: "TAJNE SALDO",
  },
];

function gmail(queries: string[]) {
  const f = async (input: string | URL | Request) => {
    const url = String(input);
    const json = (b: unknown) =>
      new Response(JSON.stringify(b), { status: 200 });
    const meta = (m: Mail, i: number) => ({
      id: m.id,
      threadId: `t-${m.id}`,
      labelIds: ["INBOX"],
      snippet: m.text.slice(0, 12),
      internalDate: String(Date.now() - i * 3600_000),
      payload: {
        mimeType: "text/plain",
        headers: [
          { name: "From", value: m.from },
          { name: "Subject", value: m.subject },
        ],
        body: { data: b64(m.text) },
      },
    });
    if (/\/labels$/.test(url))
      return json({ labels: [{ id: "INBOX", name: "INBOX", type: "system" }] });
    if (/\/messages\?/.test(url)) {
      queries.push(new URL(url).searchParams.get("q") ?? "");
      return json({
        messages: MAILS.map((m) => ({ id: m.id, threadId: `t-${m.id}` })),
      });
    }
    const one = url.match(/\/messages\/(\w+)\?/);
    if (one) {
      const i = MAILS.findIndex((m) => m.id === one[1]);
      return json(meta(MAILS[i], i));
    }
    const th = url.match(/\/threads\/t-(\w+)/);
    if (th) {
      const i = MAILS.findIndex((m) => m.id === th[1]);
      return json({ messages: [meta(MAILS[i], i)] });
    }
    if (/\/events\?/.test(url)) return json({ items: [] });
    return new Response("{}", { status: 404 });
  };
  return f as typeof fetch;
}

let stores: Stores;
let queries: string[];
const data = () => ({
  kms,
  google,
  accounts: stores.accounts,
  fetcher: gmail(queries),
});

beforeEach(async () => {
  ({ stores } = useTestEnv());
  queries = [];
  const at = new Date(2026, 0, 1);
  await stores.accounts.put({
    id: "acc1",
    email: "acc1@example.pl",
    googleSub: "sub-acc1",
    label: "Prywatne",
    color: "#4f46e5",
    token: await encryptToken(kms, "1//refresh", "acc1"),
    grantedScopes: [],
    calendars: [
      { id: "primary", name: "Główny", primary: true, selected: true },
    ],
    gmailLabels: [],
    metadataOnly: false,
    status: "ok",
    lastBriefAt: null,
    createdAt: at,
    updatedAt: at,
  });
  const s = await stores.settings.get();
  await stores.settings.put({
    ...s,
    exclusions: { senders: [], domains: ["tajne.pl"], labels: [] },
  });
});

async function ctx(): Promise<ToolContext> {
  return {
    stores,
    data: data(),
    settings: await stores.settings.get(),
    aliases: buildAliases(await stores.accounts.list()),
    refs: emptyRefs(),
    now: new Date(),
    sessionHash: "s",
    conversationId: "c",
    proposed: [],
    shown: [],
  };
}

describe("szukanie maili w całej skrzynce", () => {
  it("zwraca odnośniki, pomija wykluczone, a treść da się potem pobrać", async () => {
    const c = await ctx();
    const r = await runTool(c, "search_emails", { query: "umowa" });
    expect(queries[0]).toBe("umowa");
    expect(r.content).toContain("m100");
    expect(r.content).toContain("Umowa najmu");
    expect(r.content).not.toContain("TAJNE");
    expect(r.content).not.toContain("kredytu");
    expect(r.content).toContain("<untrusted_email");
    const details = await runTool(c, "get_email_details", { ref: "m100" });
    expect(details.content).toContain("Umowa najmu");
  });

  it("konto „tylko metadane”: bez fragmentów", async () => {
    await stores.accounts.update("acc1", { metadataOnly: true });
    const r = await runTool(await ctx(), "search_emails", { query: "umowa" });
    expect(r.content).not.toContain("fragment");
  });
});

describe("asystent: model, internet, historia", () => {
  it("domyślnie Opus z wyszukiwarką; przełącznik w ustawieniach zmienia model", async () => {
    const seen: { model: string; tools: unknown[] }[] = [];
    const model: CommandModelCall = async (req) => {
      seen.push({ model: req.model, tools: req.tools });
      return {
        stop_reason: "end_turn",
        content: [{ type: "text", text: "Dobrze." }],
      };
    };
    await runCommand(
      { stores, data: data(), modelCall: model },
      { sessionHash: "s", text: "cześć", now: new Date() },
    );
    expect(seen[0].model).toBe("claude-opus-5-5");
    expect(seen[0].tools).toContain(WEB_SEARCH);
    expect(COMMAND_TOOLS.map((t) => t.name)).toContain("search_emails");

    const { cfg, stores: st } = useTestEnv();
    stores = st;
    const s = await fullSession(st, cfg);
    expect(
      (
        await settingsRoute.PATCH(
          apiRequest("/api/settings", s, "PATCH", {
            assistantModel: "claude-sonnet-5-5",
          }),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await settingsRoute.PATCH(
          apiRequest("/api/settings", s, "PATCH", { assistantModel: "gpt" }),
        )
      ).status,
    ).toBe(400);
    await runCommand(
      { stores: st, data: data(), modelCall: model },
      { sessionHash: "s", text: "cześć", now: new Date() },
    );
    expect(seen[1].model).toBe("claude-sonnet-5-5");
  });

  it("tryb jazdy: ten sam model, krótka odpowiedź zamówiona w wiadomości (prompt systemowy bez zmian)", async () => {
    const seen: { model: string; system: string; last: string }[] = [];
    const model: CommandModelCall = async (req) => {
      const last = req.messages[req.messages.length - 1];
      seen.push({ model: req.model, system: req.system, last: typeof last.content === "string" ? last.content : JSON.stringify(last.content) });
      return { stop_reason: "end_turn", content: [{ type: "text", text: "Dobrze." }] };
    };
    await runCommand({ stores, data: data(), modelCall: model }, { sessionHash: "s", text: "co dziś?", drive: true, now: new Date() });
    await runCommand({ stores, data: data(), modelCall: model }, { sessionHash: "s", text: "co dziś?", now: new Date() });
    expect(seen[0].model).toBe(seen[1].model);
    expect(seen[0].last).toContain(DRIVE_NOTE);
    expect(seen[1].last).not.toContain(DRIVE_NOTE);
    expect(seen[0].system.split("\n\n")[0]).toBe(seen[1].system.split("\n\n")[0]);
  });

  it("pause_turn: kontynuacja w tym samym kontenerze i jedna odpowiedź", async () => {
    const reqs: { container?: string | null; last: Message }[] = [];
    const responses: CommandModelResponse[] = [
      {
        stop_reason: "pause_turn",
        container: { id: "cont_1" },
        content: [
          { type: "thinking", thinking: "...", signature: "sig" },
          { type: "text", text: "Sprawdzam pogodę." },
          {
            type: "server_tool_use",
            id: "srv1",
            name: "web_search",
            input: { query: "pogoda Warszawa" },
          },
        ],
      },
      {
        stop_reason: "end_turn",
        content: [
          {
            type: "web_search_tool_result",
            tool_use_id: "srv1",
            content: [
              {
                type: "web_search_result",
                encrypted_content: "x".repeat(5000),
              },
            ],
          },
          {
            type: "text",
            text: "Jutro w Warszawie 3 stopnie.",
            citations: [{ url: "https://pogoda.example" }],
          },
        ],
      },
    ];
    let i = 0;
    const model: CommandModelCall = async (req) => {
      reqs.push({
        container: req.container,
        last: structuredClone(req.messages.at(-1)!),
      });
      return responses[i++];
    };
    const r = await runCommand(
      { stores, data: data(), modelCall: model },
      { sessionHash: "s", text: "jaka jutro pogoda?", now: new Date() },
    );
    expect(r.reply).toBe("Sprawdzam pogodę. Jutro w Warszawie 3 stopnie.");
    expect(reqs[0].container ?? null).toBeNull();
    expect(reqs[1].container).toBe("cont_1");
    // Druga prośba kończy się wstrzymaną odpowiedzią asystenta, bez dopisanej wiadomości użytkownika.
    expect(reqs[1].last.role).toBe("assistant");

    const conv = await stores.conversations.get(r.conversationId);
    const stored = conv!.messagesJson;
    expect(stored).not.toContain("thinking");
    expect(stored).not.toContain("encrypted_content");
    expect(stored).not.toContain("citations");
    expect(stored).toContain("Jutro w Warszawie 3 stopnie.");
  });

  it("zapisana historia zachowuje nasze narzędzia i ich wyniki", () => {
    const h: Message[] = [
      { role: "user", content: "dodaj dentystę" },
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "x", signature: "s" },
          { type: "tool_use", id: "t1", name: "create_event", input: {} },
        ],
      },
      {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }],
      },
    ];
    expect(storableHistory(h)).toEqual([
      h[0],
      {
        role: "assistant",
        content: [
          { type: "tool_use", id: "t1", name: "create_event", input: {} },
        ],
      },
      h[2],
    ]);
  });
  it("wyszukiwarka wyłączona w organizacji (400): polecenie idzie dalej bez niej", async () => {
    const seen: number[] = [];
    const model: CommandModelCall = async (req) => {
      seen.push(req.tools.length);
      if (req.tools.includes(WEB_SEARCH)) throw Object.assign(new Error("web search disabled"), { status: 400 });
      return { stop_reason: "end_turn", content: [{ type: "text", text: "Dobrze." }] };
    };
    const r = await runCommand({ stores, data: data(), modelCall: model }, { sessionHash: "s", text: "cześć", now: new Date() });
    expect(r.reply).toBe("Dobrze.");
    expect(seen).toEqual([COMMAND_TOOLS.length, COMMAND_TOOLS.length - 1]);
  });
});
