import { accessTokenFor } from "./accounts/access";
import type { Deps } from "./data/preview";
import { listAttendees } from "./google/calendar";
import { listMessageAddresses } from "./google/gmail";
import { errorFields, log } from "./log";
import type { Stores } from "./store/types";

/*
 * Podpowiedzi kontaktów przy wpisywaniu e-maila (Spotkanie, „Zaproś” w Kalendarzu).
 * Źródła bez nowych uprawnień: nagłówki wysłanych i odebranych maili, goście
 * wydarzeń i osoby ze Spotkania. Lista żyje tylko w pamięci serwera (1 godzina),
 * nie trafia do bazy.
 */

import type { Contact } from "./contacts-match";

export type { Contact };
const TTL_MS = 3600_000;
const MAX_CONTACTS = 400;
let cache: { at: number; list: Contact[] } | null = null;

export function resetContactsCache() {
  cache = null;
}

const AUTOMATED = /(^|[._-])(no-?reply|do-?not-?reply|noreply|notifications?|mailer-daemon|postmaster|bounce|newsletter|info|support|alerts?)([._+-]|@)/i;

/** Ranking: im częściej, tym wyżej; wysłane liczą się podwójnie. Bez moich adresów i automatów. */
export function rankContacts(entries: { email: string; name: string; weight: number }[], own: Set<string>, blocked: { senders: string[]; domains: string[] }): Contact[] {
  const by = new Map<string, { email: string; name: string; score: number }>();
  for (const e of entries) {
    const email = e.email.trim().toLowerCase();
    if (!/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i.test(email) || own.has(email) || AUTOMATED.test(email)) continue;
    const domain = email.split("@")[1];
    if (blocked.senders.includes(email) || blocked.domains.includes(domain)) continue;
    const cur = by.get(email) ?? { email, name: "", score: 0 };
    cur.score += e.weight;
    const name = e.name.trim().replace(/^"|"$/g, "");
    if (name && name.toLowerCase() !== email && !cur.name) cur.name = name;
    by.set(email, cur);
  }
  return [...by.values()]
    .sort((a, b) => b.score - a.score || a.email.localeCompare(b.email))
    .slice(0, MAX_CONTACTS)
    .map(({ email, name }) => ({ email, name }));
}

export async function contactList(deps: { stores: Stores; data: Deps }, now: Date): Promise<Contact[]> {
  if (cache && now.getTime() - cache.at < TTL_MS) return cache.list;
  const [accounts, settings, meetings] = await Promise.all([deps.stores.accounts.list(), deps.stores.settings.get(), deps.stores.meetings.list()]);
  const entries: { email: string; name: string; weight: number }[] = meetings.map((m) => ({ email: m.inviteeEmail, name: "", weight: 3 }));
  const from = new Date(now.getTime() - 180 * 86400_000);
  const to = new Date(now.getTime() + 60 * 86400_000);
  await Promise.all(
    accounts
      .filter((a) => a.status === "ok" && !a.metadataOnly)
      .map(async (a) => {
        try {
          const token = await accessTokenFor(deps.data, a);
          const [sent, got, ...cals] = await Promise.all([
            listMessageAddresses(deps.data.fetcher, token, "in:sent newer_than:365d", 100),
            listMessageAddresses(deps.data.fetcher, token, "in:inbox newer_than:90d -category:promotions -category:social -category:updates -category:forums", 60),
            ...a.calendars.filter((c) => c.selected).map((c) => listAttendees(deps.data.fetcher, token, c.id, from, to)),
          ]);
          for (const s of sent) entries.push({ email: s.address, name: s.name, weight: 2 });
          for (const s of got) entries.push({ email: s.address, name: s.name, weight: 1 });
          for (const c of cals.flat()) entries.push({ email: c.email, name: c.name, weight: 2 });
        } catch (err) {
          log("WARNING", "contacts.account-error", errorFields(err));
        }
      }),
  );
  const own = new Set(accounts.map((a) => a.email.toLowerCase()));
  const list = rankContacts(entries, own, settings.exclusions);
  cache = { at: now.getTime(), list };
  return list;
}
