import { z } from "zod";

/**
 * Konfiguracja z zmiennych środowiskowych. Czytana leniwie (przy pierwszym
 * żądaniu), żeby `next build` nie wymagał sekretów.
 */
const schema = z.object({
  APP_ORIGIN: z.string().url().transform((s) => s.replace(/\/$/, "")),
  ALLOWED_EMAILS: z.string().min(3),
  GOOGLE_CLIENT_ID: z.string().min(10),
  GOOGLE_CLIENT_SECRET: z.string().trim().min(1),
  /** Etap 4: aplikacja w Microsoft Entra (konta Outlook). Puste = podłączanie Microsoft wyłączone. */
  MICROSOFT_CLIENT_ID: z.string().trim().default(""),
  MICROSOFT_CLIENT_SECRET: z.string().trim().default(""),
  TICK_AUDIENCE: z.string().default(""),
  INVOKER_SA_EMAIL: z.string().default(""),
  SESSION_ABSOLUTE_HOURS: z.coerce.number().positive().default(8),
  SESSION_IDLE_MINUTES: z.coerce.number().positive().default(60),
  STORE: z.enum(["firestore", "memory"]).default("firestore"),
  GCP_PROJECT_ID: z.string().default(""),
  GCP_REGION: z.string().default("europe-central2"),
  /** Pełna nazwa klucza KMS. Domyślnie klucz utworzony przez Terraform. */
  KMS_KEY_NAME: z.string().default(""),
  /** Tylko praca lokalna: klucz 32 bajty w base64 zamiast Cloud KMS. */
  LOCAL_KMS_KEY: z.string().default(""),
  /** Etap 2b: baza Firestore z kluczami użytkowników i klucz KMS, który je opakowuje. Puste = wyłączone. */
  KEYS_DATABASE: z.string().regex(/^$|^[a-z][a-z0-9-]{2,62}$/).default(""),
  USER_KEYS_KMS_KEY: z.string().default(""),
  /** Klucz API Claude z Secret Managera. „PLACEHOLDER” = jeszcze nieustawiony. */
  ANTHROPIC_API_KEY: z.string().trim().default(""),
  /** Kolejka Cloud Tasks generowania. Pusta = generowanie w samym żądaniu (praca lokalna). */
  TASKS_QUEUE: z.string().default(""),
  /** Para kluczy VAPID jako JSON {"publicKey","privateKey"} z sekretu vapid-private-key. */
  VAPID_KEYS: z.string().trim().default(""),
  /** Klucz Speechify z Secret Managera. „PLACEHOLDER” = nagrania wyłączone (zostaje głos przeglądarki). */
  SPEECHIFY_API_KEY: z.string().trim().default(""),
  /** Region API Speechify: domyślnie serwery w UE. */
  SPEECHIFY_BASE_URL: z.string().url().default("https://eu.api.speechify.ai"),
  /** Bucket na nagrania. Domyślnie ten z Terraformu: {projekt}-brief-audio. */
  AUDIO_BUCKET: z.string().default(""),
  /** Środowisko: produkcja albo test (osobna usługa, baza i klucze; w aplikacji widać pasek „TEST”). */
  APP_ENV: z.enum(["production", "test"]).default("production"),
  /**
   * Układ danych, gdy w bazie nie ma jeszcze przełącznika meta/layout. Produkcja: legacy (stare kolekcje)
   * do czasu migracji (npm run migrate:users). Nowa, pusta baza (test): users.
   */
  DATA_LAYOUT_DEFAULT: z.enum(["legacy", "users"]).default("legacy"),
  /** Cloudflare Turnstile przy formularzu rejestracji: klucz witryny (jawny) i klucz tajny (Secret Manager). */
  TURNSTILE_SITE_KEY: z.string().trim().default(""),
  TURNSTILE_SECRET_KEY: z.string().trim().default(""),
});

export type AppConfig = {
  appOrigin: string;
  appHost: string;
  allowedEmails: string[];
  googleClientId: string;
  googleClientSecret: string;
  /** null = podłączanie kont Microsoft wyłączone (brak konfiguracji). */
  microsoft: { clientId: string; clientSecret: string } | null;
  tickAudience: string;
  invokerEmail: string;
  sessionAbsoluteMs: number;
  sessionIdleMs: number;
  preAuthMs: number;
  store: "firestore" | "memory";
  kmsKeyName: string;
  localKmsKey: string;
  keysDatabase: string;
  userKeysKmsKey: string;
  anthropicApiKey: string;
  gcpProject: string;
  gcpRegion: string;
  tasksQueue: string;
  vapid: { publicKey: string; privateKey: string } | null;
  speechifyApiKey: string;
  speechifyBaseUrl: string;
  audioBucket: string;
  appEnv: "production" | "test";
  dataLayoutDefault: "legacy" | "users";
  /** null = Turnstile nieustawiony (formularz rejestracji nie przyjmuje wniosków, poza pracą lokalną). */
  turnstile: { siteKey: string; secretKey: string } | null;
  isDev: boolean;
};

export function parseConfig(env: Record<string, string | undefined>): AppConfig {
  const e = schema.parse(env);
  const origin = new URL(e.APP_ORIGIN);
  const local = origin.hostname === "localhost" || origin.hostname === "127.0.0.1";
  // Klucz lokalny omija Cloud KMS, więc przyjmujemy go wyłącznie dla adresu localhost.
  if (e.LOCAL_KMS_KEY && !local) throw new Error("LOCAL_KMS_KEY jest dozwolony tylko lokalnie");
  return {
    appOrigin: e.APP_ORIGIN,
    appHost: origin.host,
    allowedEmails: parseAllowlist(e.ALLOWED_EMAILS),
    googleClientId: e.GOOGLE_CLIENT_ID,
    googleClientSecret: e.GOOGLE_CLIENT_SECRET,
    microsoft:
      e.MICROSOFT_CLIENT_ID && e.MICROSOFT_CLIENT_SECRET && e.MICROSOFT_CLIENT_SECRET !== "PLACEHOLDER"
        ? { clientId: e.MICROSOFT_CLIENT_ID, clientSecret: e.MICROSOFT_CLIENT_SECRET }
        : null,
    tickAudience: e.TICK_AUDIENCE,
    invokerEmail: e.INVOKER_SA_EMAIL.toLowerCase(),
    sessionAbsoluteMs: e.SESSION_ABSOLUTE_HOURS * 3600_000,
    sessionIdleMs: e.SESSION_IDLE_MINUTES * 60_000,
    preAuthMs: 10 * 60_000,
    store: e.STORE,
    kmsKeyName:
      e.KMS_KEY_NAME ||
      (e.GCP_PROJECT_ID ? `projects/${e.GCP_PROJECT_ID}/locations/${e.GCP_REGION}/keyRings/brief/cryptoKeys/oauth-tokens` : ""),
    localKmsKey: e.LOCAL_KMS_KEY,
    keysDatabase: e.KEYS_DATABASE,
    userKeysKmsKey: e.USER_KEYS_KMS_KEY,
    anthropicApiKey: e.ANTHROPIC_API_KEY === "PLACEHOLDER" ? "" : e.ANTHROPIC_API_KEY,
    gcpProject: e.GCP_PROJECT_ID,
    gcpRegion: e.GCP_REGION,
    tasksQueue: e.TASKS_QUEUE,
    vapid: parseVapid(e.VAPID_KEYS),
    speechifyApiKey: e.SPEECHIFY_API_KEY === "PLACEHOLDER" ? "" : e.SPEECHIFY_API_KEY,
    speechifyBaseUrl: e.SPEECHIFY_BASE_URL.replace(/\/$/, ""),
    audioBucket: e.AUDIO_BUCKET || (e.GCP_PROJECT_ID ? `${e.GCP_PROJECT_ID}-brief-audio` : ""),
    appEnv: e.APP_ENV,
    dataLayoutDefault: e.DATA_LAYOUT_DEFAULT,
    turnstile:
      e.TURNSTILE_SITE_KEY && e.TURNSTILE_SECRET_KEY && e.TURNSTILE_SECRET_KEY !== "PLACEHOLDER"
        ? { siteKey: e.TURNSTILE_SITE_KEY, secretKey: e.TURNSTILE_SECRET_KEY }
        : e.APP_ENV === "test"
          ? TURNSTILE_TEST_KEYS
          : null,
    isDev: env.NODE_ENV === "development",
  };
}

/**
 * Publiczne klucze testowe Cloudflare (zawsze „przechodzi”), z dokumentacji Turnstile. Tylko wersja testowa
 * bez własnych kluczy: pozwala sprawdzić formularz bez zakładania konta w Cloudflare.
 */
export const TURNSTILE_TEST_KEYS = { siteKey: "1x00000000000000000000AA", secretKey: "1x0000000000000000000000000000000AA" };

/** Klucze VAPID z sekretu. PLACEHOLDER albo niepoprawny JSON = powiadomienia wyłączone. */
export function parseVapid(raw: string): { publicKey: string; privateKey: string } | null {
  if (!raw || raw === "PLACEHOLDER") return null;
  try {
    const j = JSON.parse(raw) as { publicKey?: unknown; privateKey?: unknown };
    return typeof j.publicKey === "string" && typeof j.privateKey === "string" ? { publicKey: j.publicKey, privateKey: j.privateKey } : null;
  } catch {
    return null;
  }
}

export function parseAllowlist(raw: string): string[] {
  return raw
    .split(/[,;\s]+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.includes("@"));
}

let cached: AppConfig | null = null;
export function getConfig(): AppConfig {
  if (!cached) cached = parseConfig(process.env);
  return cached;
}
/** Tylko dla testów. */
export function setConfigForTests(cfg: AppConfig | null) {
  cached = cfg;
}
