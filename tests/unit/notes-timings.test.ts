import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildAliases, emptyRefs } from "@/lib/commands/context";
import { runCommand, type Block, type CommandModelCall, type CommandModelResponse } from "@/lib/commands/run";
import { runTool, TOOL_DEFS, type ToolContext } from "@/lib/commands/tools";
import { setBriefDepsForTests } from "@/lib/deps";
import { addNotes, cleanNote, MAX_NOTES, sortNotes } from "@/lib/notes";
import { DEFAULT_SETTINGS, type Stores } from "@/lib/store/types";
import { fakeGoogle, testKms } from "../fakes";
import { apiRequest, fullSession, useTestEnv } from "../helpers";

const notesRoute = await import("@/app/api/notes/route");
const noteRoute = await import("@/app/api/notes/[id]/route");
const timingsRoute = await import("@/app/api/timings/route");
const commandRoute = await import("@/app/api/command/route");

let stores: Stores;
const noFetch = (async () => new Response("{}", { status: 404 })) as typeof fetch;
const data = () => ({ kms: testKms(), google: fakeGoogle(), accounts: stores.accounts, fetcher: noFetch });

async function ctx(): Promise<ToolContext> {
  return {
    stores,
    data: data(),
    settings: await stores.settings.get(),
    aliases: buildAliases([]),
    refs: emptyRefs(),
    now: new Date("2026-12-11T08:00:00Z"),
    sessionHash: "sess-A",
    conversationId: "c1",
    proposed: [],
  };
}

const text = (t: string): Block => ({ type: "text", text: t });
const toolUse = (id: string, name: string, input: unknown): Block => ({ type: "tool_use", id, name, input });
function scripted(responses: CommandModelResponse[]): CommandModelCall {
  let i = 0;
  return async () => responses[Math.min(i++, responses.length - 1)];
}

beforeEach(async () => {
  stores = useTestEnv().stores;
  await stores.settings.put({ ...DEFAULT_SETTINGS });
});
afterEach(() => setBriefDepsForTests({}));

describe("notatki: narzędzia asystenta", () => {
  it("add_notes zapisuje od razu osobne punkty, w podanej kolejności, bez propozycji do potwierdzenia", async () => {
    const c = await ctx();
    const out = await runTool(c, "add_notes", { items: ["zadzwonić do księgowej", "  - kupić tonery  "] });
    expect(out.isError).toBeFalsy();
    expect(out.content).toContain("n1: zadzwonić do księgowej");
    expect(out.content).toContain("n2: kupić tonery");
    expect(c.proposed).toHaveLength(0);
    expect(c.notesChanged).toBe(true);
    expect(sortNotes(await stores.notes.list()).map((n) => n.text)).toEqual(["zadzwonić do księgowej", "kupić tonery"]);
  });

  it("list_notes, odhaczenie, zmiana treści i usunięcie po odnośniku", async () => {
    const c = await ctx();
    await addNotes(stores, ["mleko", "chleb", "masło"], new Date("2026-12-10T08:00:00Z"));
    const list = await runTool(c, "list_notes", {});
    expect(list.content.split("\n")).toEqual(["n1: mleko", "n2: chleb", "n3: masło"]);

    await runTool(c, "update_note", { ref: "n2", done: true });
    await runTool(c, "update_note", { ref: "n3", text: "masło extra" });
    await runTool(c, "delete_note", { ref: "n1" });

    const open = await runTool(c, "list_notes", {});
    expect(open.content).toBe("n3: masło extra\n(Odhaczonych: 1.)");
    const all = await runTool(c, "list_notes", { includeDone: true });
    expect(all.content).toContain("n2: [zrobione] chleb");
    expect((await stores.notes.list()).find((n) => n.text === "chleb")!.doneAt).toBeInstanceOf(Date);
  });

  it("nieznany odnośnik notatki: błąd z prośbą o list_notes, nic się nie zmienia", async () => {
    const c = await ctx();
    await addNotes(stores, ["mleko"], new Date());
    const out = await runTool(c, "delete_note", { ref: "n9" });
    expect(out.isError).toBe(true);
    expect(out.content).toContain("list_notes");
    expect(await stores.notes.list()).toHaveLength(1);
  });

  it("limit notatek i czyszczenie punktorów", async () => {
    expect(cleanNote("1. kupić tonery")).toBe("kupić tonery");
    expect(cleanNote("• \n ")).toBe("");
    await addNotes(stores, Array.from({ length: 20 }, (_, i) => `p${i}`), new Date());
    for (let i = 0; i < (MAX_NOTES - 20) / 20; i++) await addNotes(stores, Array.from({ length: 20 }, (_, j) => `q${i}-${j}`), new Date());
    expect(await addNotes(stores, ["jeszcze jedna"], new Date())).toHaveProperty("error");
  });

  it("narzędzia notatek są w zestawie modelu", () => {
    const names = TOOL_DEFS.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["add_notes", "list_notes", "update_note", "delete_note"]));
  });

  it("komenda zwraca notesChanged i czasy etapów", async () => {
    const r = await runCommand(
      {
        stores,
        data: data(),
        modelCall: scripted([
          { stop_reason: "tool_use", content: [toolUse("t1", "add_notes", { items: ["oddzwonić do Jana"] })] },
          { stop_reason: "end_turn", content: [text("Zapisałem.")] },
        ]),
      },
      { sessionHash: "sess-A", text: "zanotuj oddzwonić do Jana", now: new Date() },
    );
    expect(r.notesChanged).toBe(true);
    expect(r.reply).toBe("Zapisałem.");
    expect(r.timing.modelMs).toHaveLength(2);
    expect(r.timing.model).toBe(DEFAULT_SETTINGS.assistantModel);
    expect(r.timing.prepMs).toBeGreaterThanOrEqual(0);
  });
});

describe("notatki i czasy: endpointy", () => {
  it("dodanie, odhaczenie, usunięcie; bez CSRF nic się nie zapisuje", async () => {
    const env = useTestEnv();
    stores = env.stores;
    const s = await fullSession(stores, env.cfg);
    const add = await notesRoute.POST(apiRequest("/api/notes", s, "POST", { text: "tonery\nksięgowa" }));
    expect(add.status).toBe(200);
    const list = (await (await notesRoute.GET(apiRequest("/api/notes", s))).json()) as { items: { id: string; text: string; done: boolean }[] };
    expect(list.items.map((n) => n.text)).toEqual(["tonery", "księgowa"]);
    const id = list.items[0].id;
    const params = { params: Promise.resolve({ id }) };
    const done = await noteRoute.PATCH(apiRequest(`/api/notes/${id}`, s, "PATCH", { done: true }), params);
    expect(((await done.json()) as { item: { done: boolean } }).item.done).toBe(true);
    const noCsrf = await noteRoute.DELETE(apiRequest(`/api/notes/${id}`, { cookie: s.cookie, csrf: "zly" }, "DELETE"), params);
    expect(noCsrf.status).toBe(403);
    expect(await stores.notes.get(id)).not.toBeNull();
    expect((await noteRoute.DELETE(apiRequest(`/api/notes/${id}`, s, "DELETE"), params)).status).toBe(200);
    expect(await stores.notes.get(id)).toBeNull();
  });

  it("pomiary: zapis samych liczb, najwyżej 30 ostatnich, odpowiedź komendy ma czasy i znacznik zimnego startu", async () => {
    const env = useTestEnv();
    stores = env.stores;
    const s = await fullSession(stores, env.cfg);
    const rec = { sttMode: "server", sttMs: 900, requestMs: 3000, prepMs: 400, modelMs: [1800, 600], toolsMs: 150, saveMs: 30, ttsMs: 1100, totalMs: 5000, cold: false, model: "claude-opus-5-5", steps: 2 };
    for (let i = 0; i < 32; i++) expect((await timingsRoute.POST(apiRequest("/api/timings", s, "POST", rec))).status).toBe(200);
    expect(await stores.timings.list()).toHaveLength(30);
    expect((await timingsRoute.POST(apiRequest("/api/timings", s, "POST", { ...rec, model: "Ala <a@b.pl>" }))).status).toBe(400);

    setBriefDepsForTests({ commandModel: scripted([{ stop_reason: "end_turn", content: [text("Dzień dobry.")] }]), data: data() });
    const res = await commandRoute.POST(apiRequest("/api/command", s, "POST", { text: "cześć" }));
    const body = (await res.json()) as { timing: { cold: boolean; modelMs: number[] } };
    expect(typeof body.timing.cold).toBe("boolean");
    expect(body.timing.modelMs).toHaveLength(1);
  });
});
