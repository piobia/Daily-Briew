import { randomUUID } from "node:crypto";
import type { Deps as DataDeps } from "../data/preview";
import { actionView, type ActionView } from "../commands/actions";
import { accountAlias, buildAliases, emptyRefs } from "../commands/context";
import { isoWarsaw } from "../commands/format";
import { runTool, type ToolContext } from "../commands/tools";
import type { Stores } from "../store/types";
import { zonedTime } from "../time";
import type { BriefRecord } from "./types";

export type TaskResult = { action: ActionView | null; note: string | null };

/** Godzina przypomnienia o terminie z maila. */
const REMIND_HOUR = 9;
const REMIND_MINUTES = 30;

/** Tytuł wydarzenia z zadania: „Termin: …” (do 120 znaków). */
export function taskTitle(ask: string): string {
  const t = `Termin: ${ask.replace(/\s+/g, " ").trim()}`;
  return t.length > 120 ? `${t.slice(0, 119)}…` : t;
}

/** Początek przypomnienia: dzień terminu o 9:00; gdy to już minęło dziś, najbliższa pełna godzina. */
export function reminderStart(date: string, now: Date): Date | null {
  const [y, m, d] = date.split("-").map(Number);
  if (!y || !m || !d) return null;
  const at = zonedTime(y, m, d, REMIND_HOUR);
  if (at > now) return at;
  const endOfDay = zonedTime(y, m, d, 21);
  if (now >= endOfDay) return null;
  const next = new Date(Math.ceil((now.getTime() + 60_000) / 3_600_000) * 3_600_000);
  return next < endOfDay ? next : null;
}

/**
 * „Do kalendarza” przy zadaniu z briefu: oczekująca propozycja create_event na koncie maila.
 * Idzie przez to samo narzędzie co komendy (walidacja, konto), a wykonać ją można tylko przez /api/actions/{id}/confirm.
 */
export async function proposeTask(
  deps: { stores: Stores; data: DataDeps },
  p: { sessionHash: string; brief: BriefRecord; ref: string; now: Date },
): Promise<TaskResult> {
  const a = p.brief.content?.actionRequired.find((x) => x.ref === p.ref);
  if (!a) return { action: null, note: "Nie ma takiego zadania w tym briefie." };
  if (!a.deadline.date) return { action: null, note: "To zadanie nie ma daty." };
  const start = reminderStart(a.deadline.date, p.now);
  if (!start) return { action: null, note: "Termin już minął." };
  const { stores } = deps;
  const [accounts, settings] = await Promise.all([stores.accounts.list(), stores.settings.get()]);
  const aliases = buildAliases(accounts);
  const alias = aliases.accounts.some((x) => x.account.id === a.accountId) ? accountAlias(aliases, a.accountId) : undefined;
  const ctx: ToolContext = { stores, data: deps.data, settings, aliases, refs: emptyRefs(), now: p.now, sessionHash: p.sessionHash, conversationId: randomUUID(), proposed: [], shown: [] };
  const out = await runTool(ctx, "create_event", { title: taskTitle(a.ask), start: isoWarsaw(start), durationMinutes: REMIND_MINUTES, ...(alias ? { account: alias } : {}) });
  const rec = ctx.proposed[0] ? await stores.actions.get(ctx.proposed[0]) : null;
  return { action: rec ? actionView(rec, p.now) : null, note: rec ? null : out.content };
}
