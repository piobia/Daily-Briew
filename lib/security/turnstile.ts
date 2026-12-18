import type { AppConfig } from "../config";
import { log } from "../log";

export const TURNSTILE_SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js";
const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export type TurnstileCheck = (token: string, ip: string | null) => Promise<boolean>;

/**
 * Sprawdzenie Cloudflare Turnstile po stronie serwera (formularz rejestracji). Odpowiedź z przeglądarki
 * sama w sobie nic nie znaczy: liczy się tylko wynik siteverify. Przy błędzie sieci odmowa.
 */
export function turnstileCheck(cfg: Pick<AppConfig, "turnstile" | "store" | "appHost">, fetcher: typeof fetch = fetch): TurnstileCheck | null {
  if (!cfg.turnstile) {
    // Praca lokalna (magazyn w pamięci) bez kluczy: formularz działa bez sprawdzenia.
    return cfg.store === "memory" ? async () => true : null;
  }
  const { secretKey } = cfg.turnstile;
  return async (token, ip) => {
    if (!token || token.length > 2048) return false;
    const form = new URLSearchParams({ secret: secretKey, response: token });
    if (ip) form.set("remoteip", ip);
    try {
      const res = await fetcher(VERIFY_URL, { method: "POST", body: form, signal: AbortSignal.timeout(8000) });
      if (!res.ok) return false;
      const j = (await res.json()) as { success?: boolean; hostname?: string; "error-codes"?: string[] };
      if (j.success !== true) {
        log("WARNING", "turnstile.failed", { reason: (j["error-codes"] ?? []).join(",").slice(0, 80) });
        return false;
      }
      return true;
    } catch {
      log("WARNING", "turnstile.unreachable");
      return false;
    }
  };
}
