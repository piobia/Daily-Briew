import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildAliases, emptyRefs } from "@/lib/commands/context";
import { runCommand, type Block, type CommandModelCall, type CommandModelResponse } from "@/lib/commands/run";
import { runTool, type ToolContext } from "@/lib/commands/tools";
import { bargeInDetector, endIntent, takeSentence } from "@/lib/client/speech";
import { setBriefDepsForTests } from "@/lib/deps";
import { addNotes, archiveDone, sortNotes } from "@/lib/notes";
import { DEFAULT_SETTINGS, type Stores } from "@/lib/store/types";
import { fakeGoogle, testKms } from "../fakes";
import { apiRequest, fullSession, request, useTestEnv } from "../helpers";

const commandRoute = await import("@/app/api/command/route");
const notesRoute = await import("@/app/api/notes/route");
const noteRoute = await import("@/app/api/notes/[id]/route");
const archiveRoute = await import("@/app/api/notes/archiwizuj/route");

let stores: Stores;
const noFetch = (async () => new Response("{}", { status: 404 })) as typeof fetch;
const data = () => ({ kms: testKms(), google: fakeGoogle(), accounts: stores.accounts, fetcher: noFetch });
const text = (t: string): Block => ({ type: "text", text: t });
const toolUse = (id: string, name: string, input: unknown): Block => ({ type: "tool_use", id, name, input });

/** Model na niby, który „pisze” tekst kawałkami przez onText. */
function streaming(responses: { res: CommandModelResponse; chunks?: string[] }[]): CommandModelCall {
  let i = 0;
  return async ({ onText }) => {
    const r = responses[Math.min(i++, responses.length - 1)];
    for (const c of r.chunks ?? []) onText?.(c);
    return r.res;
  };
}

beforeEach(async () => {
  stores = useTestEnv().stores;
  await stores.settings.put({ ...DEFAULT_SETTINGS });
});
afterEach(() => setBriefDepsForTests({}));

describe("strumień odpowiedzi", () => {
  it("runCommand przekazuje tekst kawałkami; kroki rozdziela spacja", async () => {
    const got: string[] = [];
    const r = await runCommand(
      {
        stores,
        data: data(),
        modelCall: streaming([
          { chunks: ["Spraw", "dzam."], res: { stop_reason: "tool_use", content: [text("Sprawdzam."), toolUse("t1", "list_notes", {})] } },
          { chunks: ["Nie masz ", "notatek."], res: { stop_reason: "end_turn", content: [text("Nie masz notatek.")] } },
        ]),
      },
      { sessionHash: "s", text: "co mam na liście", now: new Date(), onText: (d) => got.push(d) },
    );
    expect(got.join("")).toBe("Sprawdzam. Nie masz notatek.");
    expect(r.reply).toBe("Nie masz notatek.");
  });

  it("POST /api/command z Accept: NDJSON: linie text, na końcu done z całym wynikiem", async () => {
    const env = useTestEnv();
    stores = env.stores;
    const s = await fullSession(stores, env.cfg);
    setBriefDepsForTests({
      commandModel: streaming([{ chunks: ["Dzień ", "dobry."], res: { stop_reason: "end_turn", content: [text("Dzień dobry.")] } }]),
      data: data(),
    });
    const req = request("/api/command", {
      method: "POST",
      cookie: s.cookie,
      headers: { origin: env.cfg.appOrigin, "content-type": "application/json", "x-csrf-token": s.csrf, accept: "application/x-ndjson" },
      body: JSON.stringify({ text: "cześć" }),
    });
    const res = await commandRoute.POST(req);
    expect(res.headers.get("content-type")).toContain("application/x-ndjson");
    const lines = (await res.text()).trim().split("\n").map((l) => JSON.parse(l) as { t: string; d?: string; r?: { reply: string; timing: { cold: boolean } } });
    expect(lines.filter((l) => l.t === "text").map((l) => l.d)).toEqual(["Dzień ", "dobry."]);
    const done = lines.at(-1)!;
    expect(done.t).toBe("done");
    expect(done.r!.reply).toBe("Dzień dobry.");
    expect(typeof done.r!.timing.cold).toBe("boolean");
  });

  it("bez nagłówka NDJSON odpowiedź jest jak dotąd (JSON)", async () => {
    const env = useTestEnv();
    stores = env.stores;
    const s = await fullSession(stores, env.cfg);
    setBriefDepsForTests({ commandModel: streaming([{ chunks: ["x"], res: { stop_reason: "end_turn", content: [text("Hej.")] } }]), data: data() });
    const res = await commandRoute.POST(apiRequest("/api/command", s, "POST", { text: "cześć" }));
    expect(((await res.json()) as { reply: string }).reply).toBe("Hej.");
  });
});

describe("lektor i rozmowa", () => {
  it("zdania z bufora: pierwsze krótkie, dalsze łączone", () => {
    expect(takeSentence("Dobrze. Masz dziś", 12)).toBeNull();
    expect(takeSentence("Masz dwie rzeczy. Pierwsza", 12)).toEqual(["Masz dwie rzeczy.", "Pierwsza"]);
    expect(takeSentence("Tak. Masz dwie rzeczy. O czternastej", 12)).toEqual(["Tak. Masz dwie rzeczy.", "O czternastej"]);
    expect(takeSentence("Bez końca zdania", 12)).toBeNull();
  });

  it("wejście w słowo: echo lektora nie przerywa, wyraźnie głośniejszy głos tak", () => {
    const d = bargeInDetector();
    let t = 0;
    // Echo lektora na stałym poziomie przez 3 s: bez przerwania.
    for (; t < 3000; t += 50) expect(d.push(0.03 + (t % 200 === 0 ? 0.01 : 0), t)).toBe(false);
    // Krótki trzask (100 ms): bez przerwania.
    expect(d.push(0.3, t)).toBe(false);
    expect(d.push(0.3, (t += 50))).toBe(false);
    expect(d.push(0.03, (t += 50))).toBe(false);
    // Mowa przez 400 ms: przerwanie.
    let fired = false;
    for (let k = 0; k < 9; k++) fired = d.push(0.25, (t += 50)) || fired;
    expect(fired).toBe(true);
  });

  it("„koniec” kończy rozmowę, zwykłe polecenie nie", () => {
    expect(endIntent("Koniec")).toBe(true);
    expect(endIntent("dziękuję, to wszystko")).toBe(true);
    expect(endIntent("zakończ")).toBe(true);
    expect(endIntent("dodaj koniec projektu do kalendarza na piątek")).toBe(false);
    expect(endIntent("co mam jutro")).toBe(false);
  });
});

describe("archiwum notatek", () => {
  async function ctx(): Promise<ToolContext> {
    return { stores, data: data(), settings: await stores.settings.get(), aliases: buildAliases([]), refs: emptyRefs(), now: new Date(), sessionHash: "s", conversationId: "c", proposed: [] };
  }

  it("archiwizacja zrobionych: znikają z listy, nie liczą się do limitu, można przywrócić", async () => {
    await addNotes(stores, ["mleko", "chleb"], new Date());
    const c = await ctx();
    await runTool(c, "list_notes", {});
    await runTool(c, "update_note", { ref: "n1", done: true });
    const out = await runTool(c, "archive_done_notes", {});
    expect(out.content).toContain("1");
    expect(sortNotes(await stores.notes.list()).map((n) => n.text)).toEqual(["chleb"]);
    expect((await runTool(c, "list_notes", { includeDone: true })).content).not.toContain("mleko");
    await runTool(c, "update_note", { ref: "n1", archived: false });
    expect(sortNotes(await stores.notes.list()).map((n) => n.text)).toEqual(["chleb", "mleko"]);
    expect(await archiveDone(stores, new Date())).toBe(1);
  });

  it("endpointy: lista bez archiwum, ?archiwum=1, zbiorcze archiwizowanie, przywrócenie", async () => {
    const env = useTestEnv();
    stores = env.stores;
    const s = await fullSession(stores, env.cfg);
    await notesRoute.POST(apiRequest("/api/notes", s, "POST", { text: "a\nb" }));
    const list = (await (await notesRoute.GET(apiRequest("/api/notes", s))).json()) as { items: { id: string; text: string }[] };
    const a = list.items.find((n) => n.text === "a")!;
    await noteRoute.PATCH(apiRequest(`/api/notes/${a.id}`, s, "PATCH", { done: true }), { params: Promise.resolve({ id: a.id }) });
    const arch = (await (await archiveRoute.POST(apiRequest("/api/notes/archiwizuj", s, "POST"))).json()) as { count: number };
    expect(arch.count).toBe(1);
    const after = (await (await notesRoute.GET(apiRequest("/api/notes", s))).json()) as { items: { text: string }[]; archived: number };
    expect(after.items.map((n) => n.text)).toEqual(["b"]);
    expect(after.archived).toBe(1);
    const archive = (await (await notesRoute.GET(apiRequest("/api/notes?archiwum=1", s))).json()) as { items: { id: string; archived: boolean }[] };
    expect(archive.items).toEqual([expect.objectContaining({ id: a.id, archived: true })]);
    await noteRoute.PATCH(apiRequest(`/api/notes/${a.id}`, s, "PATCH", { archived: false }), { params: Promise.resolve({ id: a.id }) });
    const back = (await (await notesRoute.GET(apiRequest("/api/notes", s))).json()) as { items: { text: string }[] };
    expect(back.items.map((n) => n.text).sort()).toEqual(["a", "b"]);
  });
});
