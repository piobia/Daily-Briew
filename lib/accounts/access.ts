import { InvalidGrantError, type GoogleOAuth } from "../auth/google";
import { decryptToken, encryptToken } from "../crypto/envelope";
import { USER_KEY_VERSION } from "../crypto/user-keys";
import { errorFields, log } from "../log";
import type { Kms } from "../crypto/kms";
import type { AccountRecord, AccountStore } from "../store/types";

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
const tokenCache = new WeakMap<GoogleOAuth, Map<string, { token: string; until: number }>>();

function cacheKey(account: AccountRecord) {
  return `${account.id}:${JSON.stringify(account.token)}`;
}

/** Po unieważnieniu lub odłączeniu konta token z pamięci nie może być użyty ponownie. */
export function forgetAccessToken(google: GoogleOAuth, account: AccountRecord) {
  const m = tokenCache.get(google);
  if (!m) return;
  for (const k of m.keys()) if (k.startsWith(`${account.id}:`)) m.delete(k);
}

/**
 * Access token dla konta danych. Refresh token jest odszyfrowany tylko w pamięci,
 * na czas tego wywołania. Unieważniony token oznacza konto jako „do ponownego podłączenia”.
 */
export async function accessTokenFor(
  deps: { kms: Kms; google: GoogleOAuth; accounts: AccountStore },
  account: AccountRecord,
): Promise<string> {
  if (account.status === "needs_reconnect") throw new NeedsReconnectError();
  let cache = tokenCache.get(deps.google);
  if (!cache) tokenCache.set(deps.google, (cache = new Map()));
  const key = cacheKey(account);
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.token;
  const refresh = await decryptToken(deps.kms, account.token, account.id);
  await upgradeToUserKey(deps, account, refresh);
  try {
    const token = await deps.google.refreshAccessToken(refresh);
    cache.set(key, { token, until: Date.now() + TOKEN_TTL_MS });
    return token;
  } catch (err) {
    if (err instanceof InvalidGrantError) {
      forgetAccessToken(deps.google, account);
      await deps.accounts.update(account.id, { status: "needs_reconnect", updatedAt: new Date() });
      throw new NeedsReconnectError();
    }
    throw err;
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
export async function disconnectAccount(deps: { kms: Kms; google: GoogleOAuth; accounts: AccountStore }, account: AccountRecord) {
  let revoked = true;
  forgetAccessToken(deps.google, account);
  try {
    const refresh = await decryptToken(deps.kms, account.token, account.id);
    await deps.google.revoke(refresh);
  } catch {
    revoked = false;
  }
  await deps.accounts.delete(account.id);
  return { revoked };
}
