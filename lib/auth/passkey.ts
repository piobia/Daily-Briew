import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import type { AppConfig } from "../config";
import { rotateSession } from "../session";
import type { SessionRecord, Stores } from "../store/types";

const RP_NAME = "Brief";
const CHALLENGE_TTL_MS = 5 * 60_000;
// Jeden użytkownik, więc stały identyfikator użytkownika WebAuthn.
const USER_ID = new TextEncoder().encode("brief-owner");

function rpId(cfg: AppConfig) {
  return new URL(cfg.appOrigin).hostname;
}

/**
 * Passkeye działające na obecnej domenie. Passkey jest przypisany do domeny, więc po jej
 * zmianie stare klucze nie zadziałają: traktujemy je jak brak passkeya, żeby po Google
 * dało się utworzyć nowy. Wpisy bez `rpId` powstały przed zapisywaniem domeny, czyli na starym adresie.
 */
export async function currentPasskeys(stores: Pick<Stores, "passkeys">, cfg: AppConfig) {
  const id = rpId(cfg);
  return (await stores.passkeys.list()).filter((p) => p.rpId === id);
}

/**
 * Rejestracja passkeya jest dozwolona:
 * - po samym Google (etap `google`) tylko wtedy, gdy nie ma jeszcze żadnego passkeya (pierwsze logowanie),
 * - w pełnej sesji zawsze (dodanie kolejnego urządzenia).
 */
export async function canRegister(stores: Stores, cfg: AppConfig, session: SessionRecord) {
  if (session.stage === "full") return true;
  if (session.stage !== "google") return false;
  return (await currentPasskeys(stores, cfg)).length === 0;
}

export async function registrationOptions(stores: Stores, cfg: AppConfig, hash: string, session: SessionRecord, now = new Date()) {
  const existing = await currentPasskeys(stores, cfg);
  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: rpId(cfg),
    userID: USER_ID,
    userName: session.email ?? "brief",
    userDisplayName: "Brief",
    attestationType: "none",
    excludeCredentials: existing.map((p) => ({ id: p.id, transports: p.transports as AuthenticatorTransport[] })),
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
  await stores.sessions.update(hash, { webauthn: { challenge: options.challenge, kind: "register", createdAt: now } });
  return options;
}

function pendingChallenge(session: SessionRecord, kind: "register" | "authenticate", now: Date) {
  const w = session.webauthn;
  if (!w || w.kind !== kind) return null;
  if (now.getTime() - w.createdAt.getTime() > CHALLENGE_TTL_MS) return null;
  return w.challenge;
}

export async function verifyRegistration(
  stores: Stores,
  cfg: AppConfig,
  hash: string,
  session: SessionRecord,
  response: RegistrationResponseJSON,
  deviceLabel: string,
  now = new Date(),
): Promise<{ ok: true; cookieId: string | null } | { ok: false }> {
  const challenge = pendingChallenge(session, "register", now);
  if (!challenge) return { ok: false };
  const result = await verifyRegistrationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: cfg.appOrigin,
    expectedRPID: rpId(cfg),
    requireUserVerification: true,
  });
  await stores.sessions.update(hash, { webauthn: null });
  if (!result.verified) return { ok: false };
  const c = result.registrationInfo.credential;
  await stores.passkeys.add({
    id: c.id,
    publicKey: Buffer.from(c.publicKey).toString("base64url"),
    counter: c.counter,
    transports: c.transports ?? [],
    deviceLabel: deviceLabel.slice(0, 40),
    createdAt: now,
    rpId: rpId(cfg),
  });
  // Pierwsza rejestracja po Google kończy logowanie: sesja przechodzi na etap `full` pod nowym ID.
  if (session.stage === "google") {
    const next = await rotateSession(stores.sessions, cfg, hash, { stage: "full", email: session.email, uid: session.uid ?? null }, now);
    return { ok: true, cookieId: next.id };
  }
  return { ok: true, cookieId: null };
}

/**
 * Opcje logowania passkeyem. `discoverable`: bez listy dozwolonych kluczy, więc telefon
 * sam pokazuje swoje passkeye dla tej domeny (z listą Android potrafi od razu zaproponować
 * klucz NFC). Weryfikacja i tak przyjmuje tylko passkeye zapisane w bazie.
 */
export async function authenticationOptions(stores: Pick<Stores, "passkeys" | "sessions">, cfg: AppConfig, hash: string, now = new Date(), opts: { discoverable?: boolean } = {}) {
  const existing = await currentPasskeys(stores, cfg);
  const options = await generateAuthenticationOptions({
    rpID: rpId(cfg),
    allowCredentials: opts.discoverable ? [] : existing.map((p) => ({ id: p.id, transports: p.transports as AuthenticatorTransport[] })),
    userVerification: "required",
  });
  await stores.sessions.update(hash, { webauthn: { challenge: options.challenge, kind: "authenticate", createdAt: now } });
  return options;
}

export async function verifyAuthentication(
  stores: Stores,
  cfg: AppConfig,
  hash: string,
  session: SessionRecord,
  response: AuthenticationResponseJSON,
  now = new Date(),
): Promise<{ ok: true; cookieId: string } | { ok: false }> {
  const challenge = pendingChallenge(session, "authenticate", now);
  // Etap `google` (nowe urządzenie: Google, potem passkey) albo sesja odblokowania
  // samym passkeyem (`pre` bez rozpoczętego logowania Google).
  const unlock = session.stage === "pre" && !session.oauth;
  if (!challenge || (session.stage !== "google" && !unlock)) return { ok: false };
  const passkey = await stores.passkeys.get(response.id);
  if (!passkey || passkey.rpId !== rpId(cfg)) return { ok: false };
  const result = await verifyAuthenticationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: cfg.appOrigin,
    expectedRPID: rpId(cfg),
    requireUserVerification: true,
    credential: {
      id: passkey.id,
      publicKey: new Uint8Array(Buffer.from(passkey.publicKey, "base64url")),
      counter: passkey.counter,
      transports: passkey.transports as AuthenticatorTransport[],
    },
  });
  await stores.sessions.update(hash, { webauthn: null });
  if (!result.verified) return { ok: false };
  await stores.passkeys.updateCounter(passkey.id, result.authenticationInfo.newCounter);
  // Właściciel sesji: z sesji (etap `google`) albo z passkeya (logowanie samym passkeyem).
  // Passkey sprzed etapu wielu użytkowników nie ma właściciela: bramka przypisze wtedy właściciela aplikacji.
  const uid = session.uid ?? passkey.uid ?? null;
  const next = await rotateSession(stores.sessions, cfg, hash, { stage: "full", email: session.email, uid }, now);
  return { ok: true, cookieId: next.id };
}
