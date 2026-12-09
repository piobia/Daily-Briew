import { randomUUID } from "node:crypto";
import type { Deps as DataDeps } from "../data/preview";
import type { ConversationRecord, Stores } from "../store/types";
import { actionView, type ActionView } from "./actions";
import { buildAliases, emptyRefs, mailRef, type MailRefC, type Refs } from "./context";
import { CONVERSATION_TTL_MS, repairHistory, type Message } from "./run";
import { runTool, type MailCard, type ToolContext } from "./tools";

export type ReviewResult = {
  conversationId: string;
  card: MailCard | null;
  /** Zdanie do pokazania, gdy nie ma karty (np. koniec przeglądu, błąd). */
  note: string | null;
  action: ActionView | null;
};

/**
 * Przyciski karty przeglądu, bez Claude: „Zostaw” bierze następny mail, „Do kosza”
 * tworzy oczekującą akcję. Wykonanie i tak idzie tylko przez /api/actions/{id}/confirm.
 * Do historii rozmowy dopisujemy krótką notkę, żeby głosowe „usuń” wskazywało ten sam mail.
 */
export async function reviewStep(
  deps: { stores: Stores; data: DataDeps },
  p: { sessionHash: string; conversationId?: string | null; action: "next" | "trash"; ref?: string; thread?: { accountId: string; threadId: string }; now: Date },
): Promise<ReviewResult> {
  const { stores } = deps;
  const now = p.now;
  let conv: ConversationRecord | null = p.conversationId ? await stores.conversations.get(p.conversationId) : null;
  if (conv && (conv.sessionHash !== p.sessionHash || conv.expireAt <= now)) conv = null;
  conv ??= { id: randomUUID(), sessionHash: p.sessionHash, messagesJson: "[]", refsJson: "{}", actionIds: [], createdAt: now, updatedAt: now, expireAt: new Date(now.getTime() + CONVERSATION_TTL_MS) };
  const parsedRefs = JSON.parse(conv.refsJson) as Partial<Refs>;
  const refs: Refs = parsedRefs.items ? (parsedRefs as Refs) : emptyRefs();
  const [accounts, settings] = await Promise.all([stores.accounts.list(), stores.settings.get()]);
  const ctx: ToolContext = { stores, data: deps.data, settings, aliases: buildAliases(accounts), refs, now, sessionHash: p.sessionHash, conversationId: conv.id, proposed: [], shown: [] };

  let note: string | null = null;
  let historyNote: string;
  if (p.action === "next") {
    const out = await runTool(ctx, "review_next_mail", {});
    const card = ctx.shown!.at(-1);
    if (!card) note = out.content;
    historyNote = card ? `[Na ekranie pokazano mail ${card.ref} od ${card.from}, „${card.subject}”. Jeśli powiem „usuń”, chodzi o ten mail.]` : "[Na ekranie: nie ma więcej maili do przeglądu.]";
  } else {
    // Z listy maili przychodzi konto + wątek: dajemy mu odnośnik i idziemy tą samą ścieżką (wykluczenia, uprawnienia).
    let ref = p.ref ?? "";
    if (p.thread) {
      if (!accounts.some((a) => a.id === p.thread!.accountId)) note = "To konto nie jest już podłączone.";
      else ref = mailRef(refs, { accountId: p.thread.accountId, threadId: p.thread.threadId, subject: "", from: "" });
    }
    const out = note ? { content: note, isError: true } : await runTool(ctx, "trash_email", { ref });
    if (out.isError) note = out.content.replace(/Powiedz użytkownikowi, żeby /, "").replace(/^Konto/, "Konto");
    const m = refs.items[ref] as MailRefC | undefined;
    historyNote = `[Na ekranie dotknąłem „Do kosza” dla maila ${ref}${m?.subject ? ` („${m.subject}”)` : ""}.]`;
  }

  const rec = ctx.proposed[0] ? await stores.actions.get(ctx.proposed[0]) : null;
  const action = rec ? actionView(rec, now) : null;
  // Kosz z listy maili bez rozmowy: nie zakładamy rozmowy na zapas.
  if (p.thread && !p.conversationId) return { conversationId: conv.id, card: null, note, action };

  const messages = JSON.parse(conv.messagesJson) as Message[];
  messages.push({ role: "user", content: historyNote }, { role: "assistant", content: [{ type: "text", text: "Dobrze." }] });
  conv.messagesJson = JSON.stringify(repairHistory(messages).slice(-40));
  conv.refsJson = JSON.stringify(refs);
  conv.actionIds = [...conv.actionIds, ...ctx.proposed].slice(-20);
  conv.updatedAt = now;
  await stores.conversations.put(conv);

  return { conversationId: conv.id, card: ctx.shown!.at(-1) ?? null, note, action };
}
