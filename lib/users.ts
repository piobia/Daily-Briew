import type { AppConfig } from "./config";
import type { GlobalStores, SessionRecord, UserRecord } from "./store/types";

/**
 * Właściciel aplikacji (Piotr): jedyny użytkownik z rolą owner i pełną wersją (PERS).
 * Tworzony przy pierwszym użyciu, z adresami z listy dozwolonych (oba loginy = ten sam użytkownik).
 */
/** Stały identyfikator właściciela: dwa równoległe żądania nie utworzą dwóch właścicieli. */
export const OWNER_ID = "owner";

export async function ensureOwner(global: Pick<GlobalStores, "users">, cfg: Pick<AppConfig, "allowedEmails">): Promise<UserRecord> {
  const owner = await global.users.get(OWNER_ID);
  if (owner) return owner;
  const rec: UserRecord = {
    id: OWNER_ID,
    emails: cfg.allowedEmails.map((e) => e.toLowerCase()),
    role: "owner",
    features: { pers: true },
    createdAt: new Date(),
  };
  await global.users.put(rec);
  return rec;
}

/**
 * Do kogo należy sesja. uid bierzemy wyłącznie z sesji albo z adresu potwierdzonego przez Google,
 * nigdy z parametru od klienta.
 * - sesja ma uid → ten użytkownik,
 * - sesja ma e-mail przypisany do użytkownika → ten użytkownik,
 * - e-mail z listy dozwolonych albo sesja bez e-maila (sesje sprzed zmiany, logowanie samym passkeyem
 *   sprzed zmiany) → właściciel aplikacji.
 * Zwraca null, gdy sesji nie da się przypisać (wtedy odmowa).
 */
export async function resolveUid(
  global: Pick<GlobalStores, "users">,
  cfg: Pick<AppConfig, "allowedEmails">,
  session: Pick<SessionRecord, "uid" | "email">,
): Promise<string | null> {
  if (session.uid) return session.uid;
  const email = session.email?.toLowerCase() ?? null;
  if (email) {
    const u = await global.users.findByEmail(email);
    if (u) return u.id;
    if (!cfg.allowedEmails.map((e) => e.toLowerCase()).includes(email)) return null;
    const owner = await ensureOwner(global, cfg);
    if (!owner.emails.includes(email)) await global.users.put({ ...owner, emails: [...owner.emails, email] });
    return owner.id;
  }
  return (await ensureOwner(global, cfg)).id;
}

/** Czy użytkownik ma pełną wersję aplikacji (PERS). Na razie niczego nie blokuje: etap 8. */
export function hasPers(user: Pick<UserRecord, "features"> | null | undefined): boolean {
  return user?.features?.pers === true;
}
