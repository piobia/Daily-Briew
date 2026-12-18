/**
 * Prawdziwy adres klienta za Firebase Hosting (etap 1, S2) i rozpoznanie wejścia z pominięciem domeny (N2).
 *
 * Pomiar na produkcji (2026-12-18) przez domenę: X-Forwarded-For = "<klient>,<proxy Hostingu>", np.
 * "188.146.164.33,66.249.93.98". Ostatni wpis dopisuje sam Cloud Run (bezpośredni rozmówca), więc
 * nie da się go podrobić. Gdy ostatni wpis to proxy Hostingu, klientem jest wpis przedostatni,
 * który dopisał Hosting. Gdy ktoś wchodzi wprost na adres run.app, ostatni wpis to on sam,
 * a wszystko wcześniej mógł wpisać dowolnie, więc bierzemy ostatni.
 */

/**
 * Zakresy adresów proxy Firebase Hosting: własne sieci Google (bez zakresów klientów Google Cloud).
 * Logi z produkcji (2026-12-18) pokazały ruch przez domenę z 66.249, 142.250, 192.178 i 74.125.
 * Nadpisanie: env TRUSTED_PROXY_CIDRS="a/b,c/d".
 */
const DEFAULT_TRUSTED = [
  "64.233.160.0/19",
  "66.102.0.0/20",
  "66.249.64.0/19",
  "72.14.192.0/18",
  "74.125.0.0/16",
  "108.177.0.0/17",
  "142.250.0.0/15",
  "172.217.0.0/16",
  "172.253.0.0/16",
  "173.194.0.0/16",
  "192.178.0.0/15",
  "209.85.128.0/17",
  "216.58.192.0/19",
  "216.239.32.0/19",
];

function ipv4ToInt(ip: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;
  const o = m.slice(1).map(Number);
  if (o.some((x) => x > 255)) return null;
  return ((o[0] << 24) | (o[1] << 16) | (o[2] << 8) | o[3]) >>> 0;
}

export function inCidr(ip: string, cidr: string): boolean {
  const [base, bitsRaw] = cidr.split("/");
  const a = ipv4ToInt(ip);
  const b = ipv4ToInt(base ?? "");
  const bits = Number(bitsRaw);
  if (a === null || b === null || !Number.isInteger(bits) || bits < 0 || bits > 32) return false;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (a & mask) === (b & mask);
}

function trustedCidrs(): string[] {
  const env = process.env.TRUSTED_PROXY_CIDRS?.split(",").map((s) => s.trim()).filter(Boolean);
  return env?.length ? env : DEFAULT_TRUSTED;
}

function hops(headers: Headers): string[] {
  return (headers.get("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

/** Czy żądanie przyszło przez proxy Firebase Hosting (ostatni wpis to adres Hostingu). */
export function viaTrustedProxy(headers: Headers): boolean {
  const last = hops(headers).at(-1);
  return !!last && trustedCidrs().some((c) => inCidr(last, c));
}

/** Adres klienta, którego nie da się podrobić nagłówkiem. */
export function clientIp(headers: Headers): string {
  const h = hops(headers);
  if (!h.length) return "unknown";
  if (viaTrustedProxy(headers) && h.length >= 2) return h[h.length - 2];
  return h[h.length - 1];
}

/** Do logów: tylko dwa pierwsze człony adresu ostatniego wpisu (np. „66.249”), bez pełnego IP. */
export function lastHopPrefix(headers: Headers): string {
  const last = hops(headers).at(-1) ?? "";
  return last.split(".").slice(0, 2).join(".") || "brak";
}

/** Ścieżki wołane wprost na adres run.app przez Cloud Scheduler i Cloud Tasks (z tokenem OIDC). */
export function isInternalPath(path: string): boolean {
  return path === "/api/tick" || path.startsWith("/api/internal/");
}

export type DirectAccessMode = "allow" | "log" | "block";

/**
 * Tryb dla wejść z pominięciem domeny. Env DIRECT_ACCESS ma pierwszeństwo (awaryjnie: „log” albo „allow”).
 * Domyślnie: „log”, gdy aplikacja ma własną domenę (produkcja; „block” po tygodniu logów bez
 * nieoczekiwanych wpisów, decyzja Piotra 2026-12-18), „allow”, gdy działa na run.app (środowisko testowe, lokalnie).
 */
export function directAccessMode(): DirectAccessMode {
  const env = process.env.DIRECT_ACCESS;
  if (env === "allow" || env === "log" || env === "block") return env;
  const origin = process.env.APP_ORIGIN ?? "";
  let host = "";
  try {
    host = new URL(origin).hostname;
  } catch {
    return "allow";
  }
  if (!host || host === "localhost" || host.endsWith(".run.app")) return "allow";
  return "log";
}
