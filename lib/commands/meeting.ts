import type { Deps as DataDeps } from "../data/preview";
import type { Stores } from "../store/types";
import { buildAliases, emptyRefs } from "./context";
import { freeSlots, ownAccountIds, type FreeSlotsInput, type ToolContext } from "./tools";

export type MeetingSlots = {
  slots: { start: string; end: string }[];
  people: { name: string; ok: boolean; problem?: string }[];
  /** Podłączone konta innych osób (np. żony) do wyboru jednym dotknięciem. */
  others: { alias: string; label: string; color: string }[];
  error?: string;
};

/**
 * Zakładka „Spotkanie”: wspólne wolne okna z kontami podłączonymi do aplikacji (np. żony).
 * Bierzemy tylko godziny zajętości. Nic nie zapisuje i nic nie wysyła.
 */
export async function meetingSlots(deps: { stores: Stores; data: DataDeps }, p: { sessionHash: string; now: Date; find?: FreeSlotsInput }): Promise<MeetingSlots> {
  const [accounts, settings] = await Promise.all([deps.stores.accounts.list(), deps.stores.settings.get()]);
  const aliases = buildAliases(accounts);
  const ctx: ToolContext = { stores: deps.stores, data: deps.data, settings, aliases, refs: emptyRefs(), now: p.now, sessionHash: p.sessionHash, conversationId: "", proposed: [] };
  const own = ownAccountIds(ctx);
  const others = aliases.accounts.filter((a) => !own.has(a.account.id)).map((a) => ({ alias: a.alias, label: a.account.label, color: a.account.color }));
  if (!p.find) return { slots: [], people: [], others };
  const r = await freeSlots(ctx, p.find);
  if ("error" in r) return { slots: [], people: [], others, error: r.error };
  return { slots: r.slots.map((s) => ({ start: s.start.toISOString(), end: s.end.toISOString() })), people: r.people, others };
}
