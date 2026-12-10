import { describe, expect, it } from "vitest";
import { repairHistory, runCommand, type CommandModelCall, type Message } from "@/lib/commands/run";
import { useTestEnv } from "../helpers";
import { testKms, fakeGoogle } from "../fakes";

/** Zasady API: role na przemian, start od użytkownika, każdy tool_use ma tool_result zaraz po nim, brak pustych treści. */
function valid(ms: Message[]): boolean {
  if (!ms.length || ms[0].role !== "user") return false;
  for (let i = 0; i < ms.length; i++) {
    const m = ms[i];
    if (i && ms[i - 1].role === m.role) return false;
    if (typeof m.content === "string" ? !m.content.trim() : !m.content.length) return false;
    if (Array.isArray(m.content) && m.content.some((b) => b.type === "text" && !String((b as { text: string }).text).trim())) return false;
    if (m.role === "assistant" && Array.isArray(m.content)) {
      const ids = m.content.filter((b) => b.type === "tool_use").map((b) => (b as { id: string }).id);
      const next = ms[i + 1];
      const got = next && Array.isArray(next.content) ? next.content.filter((b) => b.type === "tool_result").map((b) => (b as { tool_use_id: string }).tool_use_id) : [];
      if (ids.some((id) => !got.includes(id))) return false;
    }
  }
  return true;
}

describe("naprawa historii rozmowy", () => {
  it("pusta odpowiedź asystenta i tool_use bez wyniku nie blokują rozmowy", () => {
    const broken: Message[] = [
      { role: "user", content: "przejrzyj maile" },
      { role: "assistant", content: [] },
      { role: "user", content: "dalej" },
      { role: "assistant", content: [{ type: "text", text: "" }, { type: "tool_use", id: "x1", name: "review_next_mail", input: {} }] },
      { role: "user", content: "halo" },
      { role: "assistant", content: [{ type: "text", text: "Jestem." }] },
    ];
    expect(valid(broken)).toBe(false);
    const fixed = repairHistory(broken);
    expect(valid(fixed)).toBe(true);
    expect(JSON.stringify(fixed)).toContain("Jestem.");
  });

  it("poprawna historia zostaje bez zmian", () => {
    const ok: Message[] = [
      { role: "user", content: "co jutro" },
      { role: "assistant", content: [{ type: "tool_use", id: "a", name: "list_events", input: {} }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "a", content: "nic" }] },
      { role: "assistant", content: [{ type: "text", text: "Nic." }] },
    ];
    expect(repairHistory(structuredClone(ok))).toEqual(ok);
  });

  it("gdy API odrzuca historię (400), polecenie idzie od nowa zamiast błędu", async () => {
    const { stores } = useTestEnv();
    const conv = { id: "11111111-1111-4111-8111-111111111111", sessionHash: "s", messagesJson: JSON.stringify([{ role: "user", content: "a" }, { role: "assistant", content: [{ type: "text", text: "b" }] }]), refsJson: JSON.stringify({ items: {}, nextEvent: 1 }), actionIds: [], createdAt: new Date(), updatedAt: new Date(), expireAt: new Date(Date.now() + 3600_000) };
    await stores.conversations.put(conv);
    const seen: number[] = [];
    const model: CommandModelCall = async (req) => {
      seen.push(req.messages.length);
      if (req.messages.length > 1) throw Object.assign(new Error("bad"), { status: 400 });
      return { stop_reason: "end_turn", content: [{ type: "text", text: "Dobrze." }] };
    };
    const r = await runCommand({ stores, data: { kms: testKms(), google: fakeGoogle(), accounts: stores.accounts, fetcher: fetch }, modelCall: model }, { sessionHash: "s", text: "przejrzyj maile", conversationId: conv.id, now: new Date() });
    expect(r.reply).toBe("Dobrze.");
    // Najpierw próba bez wyszukiwarki (ta sama historia), potem od nowa.
    expect(seen).toEqual([3, 3, 1]);
  });
});
