import { InvalidGrantError, type GoogleOAuth } from "../auth/google";
import { MicrosoftInvalidGrantError, type MicrosoftOAuth } from "../auth/microsoft";
import { decryptToken, encryptToken } from "../crypto/envelope";
import { USER_KEY_VERSION } from "../crypto/user-keys";
import { errorFields, log } from "../log";
import type { Kms } from "../crypto/kms";
import type { AccountRecord, AccountStore } from "../store/types";
import { msScopesFor } from "./microsoft-connect";

export type TokenDeps = { kms: Kms; google: GoogleOAuth; microsoft?: MicrosoftOAuth | null; accounts: AccountStore };

export class NeedsReconnectError extends Error {
  constructor() {
    super("needs-reconnect");
    this.name = "NeedsReconnectError";
  }
}

/**
 * Access token Google żyje godzinę. Trzymamy go w pamięci instancji przez 45 minut, żeby komenda
 * głosowa nie czekała za każdym razem na KMS i odświeżenie tokenu. Klucz: konto i jego zaszyfrowany
 * refresh token (nowe podłączenie = nowy klucz). Mapa per klient OAuth, więc testy się nie mieszają.
 */
const TOKEN_TTL_MS = 45 * 60_000;
const tokenCache = new WeakMap<object, Map<string, { token: string; until: number }>>();

function cacheKey(account: AccountRecord) {
  return `${account.id}:${JSON.stringify(account.token)}`;
}

/** Po unieważnieniu lub odłączeniu konta token z pamięci nie może być użyty ponownie. */
export function forgetAccessToken(client: object | null | undefined, account: AccountRecord) {
  const m = client ? tokenCache.get(client) : undefined;
  if (!m) return;
  for (const k of m.keys()) if (k.startsWith(`${account.id}:`)) m.delete(k);
}

/** Klient OAuth konta: Google albo Microsoft (etap 4). */
function clientOf(deps: TokenDeps, account: AccountRecord): GoogleOAuth | MicrosoftOAuth {
  if (account.provider === "microsoft") {
    if (!deps.microsoft) throw new NeedsReconnectError();
    return deps.microsoft;
  }
  return deps.google;
}

/** Microsoft przy każdym odświeżeniu wydaje nowy refresh token; zapisujemy go najwyżej raz na dobę. */
const ROTATE_SAVE_MS = 24 * 3600_000;

/**
 * Access token dla konta danych. Refresh token jest odszyfrowany tylko w pamięci,
 * na czas tego wywołania. Unieważniony token oznacza konto jako „do ponownego podłączenia”.
 */
export async function accessTokenFor(deps: TokenDeps, account: AccountRecord): Promise<string> {
  if (account.status === "needs_reconnect") throw new NeedsReconnectError();
  const client = clientOf(deps, account);
  let cache = tokenCache.get(client);
  if (!cache) tokenCache.set(client, (cache = new Map()));
  const key = cacheKey(account);
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.token;
  const refresh = await decryptToken(deps.kms, account.token, account.id);
  await upgradeToUserKey(deps, account, refresh);
  try {
    let token: string;
    if (account.provider === "microsoft") {
      const t = await (client as MicrosoftOAuth).refresh(refresh, msScopesFor(account.grantedScopes));
      token = t.accessToken;
      if (t.refreshToken && t.refreshToken !== refresh) await saveRotated(deps, account, t.refreshToken);
    } else {
      token = await (client as GoogleOAuth).refreshAccessToken(refresh);
    }
    cache.set(key, { token, until: Date.now() + TOKEN_TTL_MS });
    return token;
  } catch (err) {
    if (err instanceof InvalidGrantError || err instanceof MicrosoftInvalidGrantError) {
      forgetAccessToken(client, account);
      await deps.accounts.update(account.id, { status: "needs_reconnect", updatedAt: new Date() });
      throw new NeedsReconnectError();
    }
    throw err;
  }
}

/**
 * Etap 4: nowy refresh token Microsoft (stary działa do końca swoich 90 dni). Bez zapisu konto
 * wymagałoby ponownego podłączenia po 90 dniach. Błąd zapisu nie przerywa żądania.
 */
async function saveRotated(deps: TokenDeps, account: AccountRecord, refresh: string) {
  if (Date.now() - new Date(account.updatedAt).getTime() < ROTATE_SAVE_MS) return;
  try {
    const token = await encryptToken(deps.kms, refresh, account.id);
    await deps.accounts.update(account.id, { token, updatedAt: new Date() });
  } catch (err) {
    log("WARNING", "token.rotate-failed", errorFields(err));
  }
}

/**
 * Etap 2b: token zaszyfrowany jeszcze bezpośrednio kluczem KMS jest przy pierwszym użyciu
 * szyfrowany ponownie kluczem użytkownika. Poprzednia postać zostaje w `tokenV0` (wycofanie:
 * npm run user-keys:rollback). Bez ponownego podłączania skrzynki. Błąd nie przerywa żądania.
 */
async function upgradeToUserKey(deps: { kms: Kms; accounts: AccountStore }, account: AccountRecord, refresh: string) {
  if (!deps.kms.userBound || account.token.keyVersion === USER_KEY_VERSION) return;
  try {
    const token = await encryptToken(deps.kms, refresh, account.id);
    await deps.accounts.update(account.id, { token, tokenV0: account.token });
    log("INFO", "token.user-key", { count: 1 });
  } catch (err) {
    log("WARNING", "token.user-key-failed", errorFields(err));
  }
}

/** Odłączenie: revoke w Google (najlepsza próba), potem usunięcie zaszyfrowanego tokenu i ustawień konta. */
export async function disconnectAccount(deps: TokenDeps, account: AccountRecord) {
  let revoked = true;
  if (account.provider === "microsoft") {
    // Microsoft nie ma unieważnienia pojedynczego tokenu: usuwamy go u nas; zgodę można cofnąć na account.microsoft.com.
    forgetAccessToken(deps.microsoft, account);
  } else {
    forgetAccessToken(deps.google, account);
    try {
      const refresh = await decryptToken(deps.kms, account.token, account.id);
      await deps.google.revoke(refresh);
    } catch {
      revoked = false;
    }
  }
  await deps.accounts.delete(account.id);
  return { revoked };
}
