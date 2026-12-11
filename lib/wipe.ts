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
  // Nagrania tylko z briefów tego użytkownika (bucket jest wspólny).
  const briefIds: string[] = [];
  const now = new Date();
  let before: Date | undefined;
  for (let page = 0; page < 100; page++) {
    const batch = await stores.briefs.list({ limit: 200, before, now });
    briefIds.push(...batch.map((b) => b.id));
    if (batch.length < 200) break;
    before = batch[batch.length - 1].createdAt;
  }
  const deleteAudio = async () => {
    if (!deps.audio) return 0;
    let n = 0;
    for (const id of briefIds) n += await deps.audio.deletePrefix(`${id}/`);
    return n;
  };
  const [briefs, runs, actions, conversations, audio] = await Promise.all([
    stores.briefs.clear(),
    stores.runs.clear(),
    stores.actions.clear(),
    stores.conversations.clear(),
    deleteAudio(),
  ]);
  return { accounts: accounts.length, revokeFailed, briefs, runs, actions, conversations, audio, push: subs.length };
}

/** Słowo, które trzeba wpisać, żeby potwierdzić. */
export const WIPE_WORD = "USUŃ";
