import { createHash } from "node:crypto";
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

/**
 * Osoby testowe (tylko wersja testowa): drugi, osobny użytkownik do sprawdzania zaproszeń między
 * użytkownikami, zanim aplikacja zostanie otwarta dla innych (etap 8). Dodaje je tylko właściciel.
 */
export const MAX_TEST_USERS = 5;
export const testUserId = (email: string) => `t_${createHash("sha256").update(`test-user:${email}`).digest("hex").slice(0, 24)}`;
const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i;

export async function listTestUsers(global: Pick<GlobalStores, "users">): Promise<UserRecord[]> {
  return (await global.users.list()).filter((u) => u.role === "user" && u.id.startsWith("t_"));
}

export async function addTestUser(
  global: Pick<GlobalStores, "users">,
  cfg: Pick<AppConfig, "appEnv" | "allowedEmails">,
  raw: string,
  now = new Date(),
): Promise<{ user: UserRecord } | { error: string }> {
  if (cfg.appEnv !== "test") return { error: "Osoby testowe są tylko w wersji testowej." };
  const email = raw.trim().toLowerCase();
  if (!EMAIL.test(email)) return { error: "To nie wygląda na adres e-mail." };
  if (cfg.allowedEmails.map((e) => e.toLowerCase()).includes(email)) return { error: "To Twój adres: loguje się na Twoje konto." };
  if (await global.users.findByEmail(email)) return { error: "Ta osoba już ma dostęp." };
  if ((await listTestUsers(global)).length >= MAX_TEST_USERS) return { error: `Najwyżej ${MAX_TEST_USERS} osób testowych.` };
  const user: UserRecord = { id: testUserId(email), emails: [email], role: "user", features: { pers: false }, createdAt: now };
  await global.users.put(user);
  return { user };
}
