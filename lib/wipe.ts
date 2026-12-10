import { disconnectAccount } from "./accounts/access";
import type { AudioStorage } from "./audio/storage";
import type { Deps as DataDeps } from "./data/preview";
import type { Stores } from "./store/types";

export type WipeReport = { accounts: number; revokeFailed: number; briefs: number; runs: number; actions: number; conversations: number; audio: number; push: number };

/**
 * „Wyczyść wszystko”: odłącza konta Google (z unieważnieniem tokenów), usuwa briefy, nagrania,
 * historię komend, oczekujące akcje i subskrypcje powiadomień. Zostają: logowanie (sesje, passkeye)
 * i ustawienia, żeby można było od razu podłączyć konta od nowa.
 */
export async function wipeAll(deps: { stores: Stores; data: DataDeps; audio: AudioStorage | null }): Promise<WipeReport> {
  const { stores } = deps;
  const accounts = await stores.accounts.list();
  let revokeFailed = 0;
  for (const a of accounts) {
    const { revoked } = await disconnectAccount(deps.data, a);
    if (!revoked) revokeFailed++;
  }
  const subs = await stores.push.list();
  for (const s of subs) await stores.push.delete(s.id);
  for (const m of await stores.meetings.list()) await stores.meetings.delete(m.id);
  const [briefs, runs, actions, conversations, audio] = await Promise.all([
    stores.briefs.clear(),
    stores.runs.clear(),
    stores.actions.clear(),
    stores.conversations.clear(),
    deps.audio ? deps.audio.deleteAll() : Promise.resolve(0),
  ]);
  return { accounts: accounts.length, revokeFailed, briefs, runs, actions, conversations, audio, push: subs.length };
}

/** Słowo, które trzeba wpisać, żeby potwierdzić. */
export const WIPE_WORD = "USUŃ";
