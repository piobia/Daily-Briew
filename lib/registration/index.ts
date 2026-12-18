import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { AppConfig } from "../config";
import type { GlobalStores, RegistrationConfig, RegistrationRecord, UserRecord } from "../store/types";
import { OWNER_ID } from "../users";

/**
 * Zakładanie kont przez inne osoby (decyzja Piotra 2026-12-18):
 * formularz → wniosek → akceptacja właściciela → mail z linkiem weryfikacyjnym → logowanie Google tym adresem
 * → konto aktywne. Bez akceptacji nikt nie dostaje dostępu do niczego.
 */

/** Wersje dokumentów, które osoba akceptuje w formularzu (zmiana treści = nowa data). */
export const PRIVACY_VERSION = "2026-12-18";
export const TERMS_VERSION = "2026-12-18";

export const DEFAULT_REGISTRATION: RegistrationConfig = { open: false, maxUsers: 20 };
/** Nierozpatrzony wniosek znika po 30 dniach. */
export const REQUEST_TTL_MS = 30 * 86_400_000;
/** Link weryfikacyjny ważny 7 dni. */
export const VERIFY_TTL_MS = 7 * 86_400_000;
/** Ochrona przed zalaniem wnioskami: więcej nierozpatrzonych nie przyjmujemy. */
export const MAX_PENDING_REQUESTS = 100;
export const MAX_USERS_LIMIT = 100;

const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i;
const text = (max: number) => z.string().trim().max(max);
const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

export const requestSchema = z.object({
  firstName: text(60).min(1),
  lastName: text(80).min(1),
  email: text(200).toLowerCase().regex(EMAIL),
  phone: optional(30).refine((v) => v === null || /^\+?[0-9 ()-]{6,30}$/.test(v), "phone"),
  company: optional(120),
  purpose: optional(500),
  acceptPrivacy: z.literal(true),
  acceptTerms: z.literal(true),
  turnstile: z.string().max(2048).default(""),
});
export type RequestInput = z.infer<typeof requestSchema>;

export const requestId = (email: string) => createHash("sha256").update(`registration:${email.trim().toLowerCase()}`).digest("hex").slice(0, 32);
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export async function registrationConfig(global: Pick<GlobalStores, "registrationConfig">): Promise<RegistrationConfig> {
  return { ...DEFAULT_REGISTRATION, ...(await global.registrationConfig.get()) };
}

/** Zajęte miejsca: wszystkie konta poza właścicielem i zablokowanymi (zaproszone też zajmują miejsce). */
export function usedSeats(users: UserRecord[]): number {
  return users.filter((u) => u.role !== "owner" && u.status !== "blocked").length;
}

export type SubmitResult = "ok" | "closed" | "full";

/**
 * Nowy wniosek. Dla adresu, który ma już konto albo wniosek, też odpowiadamy „ok”, ale niczego nie zapisujemy:
 * z odpowiedzi nie da się poznać, kto ma konto.
 */
export async function submitRequest(
  global: Pick<GlobalStores, "registrations" | "registrationConfig" | "users">,
  cfg: Pick<AppConfig, "allowedEmails">,
  input: RequestInput,
  now = new Date(),
): Promise<{ result: SubmitResult; created: boolean }> {
  const conf = await registrationConfig(global);
  if (!conf.open) return { result: "closed", created: false };
  const [users, pending] = await Promise.all([global.users.list(), global.registrations.list()]);
  if (usedSeats(users) >= conf.maxUsers) return { result: "full", created: false };
  if (pending.length >= MAX_PENDING_REQUESTS) return { result: "full", created: false };
  const email = input.email.toLowerCase();
  if (cfg.allowedEmails.includes(email) || users.some((u) => u.emails.includes(email))) return { result: "ok", created: false };
  const rec: RegistrationRecord = {
    id: requestId(email),
    email,
    firstName: input.firstName,
    lastName: input.lastName,
    phone: input.phone,
    company: input.company,
    purpose: input.purpose,
    consents: { privacyVersion: PRIVACY_VERSION, termsVersion: TERMS_VERSION, at: now },
    createdAt: now,
    expireAt: new Date(now.getTime() + REQUEST_TTL_MS),
  };
  const created = await global.registrations.create(rec);
  return { result: "ok", created };
}

/** Token w linku: „{uid}.{losowe}”. W bazie tylko skrót. */
function newVerifyToken(uid: string) {
  const token = `${uid}.${randomBytes(32).toString("base64url")}`;
  return { token, tokenHash: sha(token) };
}

export function parseVerifyToken(token: string | null | undefined): { uid: string; tokenHash: string } | null {
  if (!token || token.length > 200) return null;
  const m = /^(u_[a-f0-9]{24})\.([A-Za-z0-9_-]{40,60})$/.exec(token);
  return m ? { uid: m[1], tokenHash: sha(token) } : null;
}

export type AcceptResult = { ok: true; user: UserRecord; token: string } | { ok: false; error: "not-found" | "full" | "exists" };

/** Akceptacja wniosku: konto „invited” z linkiem weryfikacyjnym, wniosek znika (dane przechodzą do konta). */
export async function acceptRequest(
  global: Pick<GlobalStores, "registrations" | "registrationConfig" | "users">,
  id: string,
  now = new Date(),
): Promise<AcceptResult> {
  const req = await global.registrations.get(id);
  if (!req) return { ok: false, error: "not-found" };
  const [conf, users] = await Promise.all([registrationConfig(global), global.users.list()]);
  if (users.some((u) => u.emails.includes(req.email))) {
    await global.registrations.delete(id);
    return { ok: false, error: "exists" };
  }
  if (usedSeats(users) >= conf.maxUsers) return { ok: false, error: "full" };
  const uid = `u_${randomBytes(12).toString("hex")}`;
  const { token, tokenHash } = newVerifyToken(uid);
  const user: UserRecord = {
    id: uid,
    emails: [req.email],
    role: "user",
    features: { pers: false },
    createdAt: now,
    status: "invited",
    profile: { firstName: req.firstName, lastName: req.lastName, phone: req.phone, company: req.company },
    consents: req.consents,
    verify: { tokenHash, expireAt: new Date(now.getTime() + VERIFY_TTL_MS) },
    verifiedAt: null,
    blockedAt: null,
    lastActiveAt: null,
  };
  await global.users.put(user);
  await global.registrations.delete(id);
  return { ok: true, user, token };
}

/** Nowy link dla konta, które jeszcze nie kliknęło poprzedniego (stary przestaje działać). */
export async function renewVerifyLink(global: Pick<GlobalStores, "users">, uid: string, now = new Date()): Promise<{ user: UserRecord; token: string } | null> {
  const user = await global.users.get(uid);
  if (!user || user.status !== "invited") return null;
  const { token, tokenHash } = newVerifyToken(uid);
  const verify = { tokenHash, expireAt: new Date(now.getTime() + VERIFY_TTL_MS) };
  await global.users.update(uid, { verify });
  return { user: { ...user, verify }, token };
}

export async function rejectRequest(global: Pick<GlobalStores, "registrations">, id: string): Promise<RegistrationRecord | null> {
  const req = await global.registrations.get(id);
  if (!req) return null;
  await global.registrations.delete(id);
  return req;
}

/** Czy link pasuje do zaproszonego konta i jest jeszcze ważny. */
export function linkMatches(user: UserRecord | null, tokenHash: string, now = new Date()): boolean {
  return !!user && user.status === "invited" && !!user.verify && user.verify.tokenHash === tokenHash && user.verify.expireAt.getTime() > now.getTime();
}

export type LoginDecision = { ok: true; uid: string } | { ok: false; reason: "none" | "blocked" | "invited" };

/**
 * Logowanie Google: kto może wejść. Właściciel (adresy z listy) zawsze. Inne konto musi być aktywne;
 * zaproszone wchodzi tylko z ważnym linkiem z maila i ten sam adres Google, wtedy staje się aktywne.
 */
export async function decideLogin(
  global: Pick<GlobalStores, "users">,
  user: UserRecord | null,
  email: string,
  verify: { uid: string; tokenHash: string } | null | undefined,
  now = new Date(),
): Promise<LoginDecision> {
  if (!user) return { ok: false, reason: "none" };
  if (user.id === OWNER_ID) return { ok: true, uid: user.id };
  if (user.status === "blocked") return { ok: false, reason: "blocked" };
  if (user.status === "invited") {
    if (!verify || verify.uid !== user.id || !user.emails.includes(email) || !linkMatches(user, verify.tokenHash, now)) return { ok: false, reason: "invited" };
    await global.users.update(user.id, { status: "active", verify: null, verifiedAt: now, lastActiveAt: now });
    return { ok: true, uid: user.id };
  }
  return { ok: true, uid: user.id };
}

export async function setBlocked(global: Pick<GlobalStores, "users">, uid: string, blocked: boolean, now = new Date()): Promise<boolean> {
  if (uid === OWNER_ID) return false;
  const user = await global.users.get(uid);
  if (!user) return false;
  if (blocked) await global.users.update(uid, { status: "blocked", blockedAt: now });
  // Odblokowanie: konto, które nie zdążyło się zweryfikować, wraca do „invited” (link trzeba wysłać ponownie).
  else await global.users.update(uid, { status: user.verifiedAt || !user.profile ? "active" : "invited", blockedAt: null });
  return true;
}

/** Czy to konto może teraz korzystać z aplikacji (sprawdzane przy każdym żądaniu). */
export function isActive(user: Pick<UserRecord, "status"> | null): boolean {
  return !!user && (user.status === undefined || user.status === "active");
}
