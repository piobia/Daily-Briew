import { z } from "zod";

/**
 * Konfiguracja z zmiennych środowiskowych. Czytana leniwie (przy pierwszym
 * żądaniu), żeby `next build` nie wymagał sekretów.
 */
const schema = z.object({
  APP_ORIGIN: z.string().url().transform((s) => s.replace(/\/$/, "")),
  ALLOWED_EMAILS: z.string().min(3),
  GOOGLE_CLIENT_ID: z.string().min(10),
  GOOGLE_CLIENT_SECRET: z.string().min(1),
  TICK_AUDIENCE: z.string().default(""),
  INVOKER_SA_EMAIL: z.string().default(""),
  SESSION_ABSOLUTE_HOURS: z.coerce.number().positive().default(8),
  SESSION_IDLE_MINUTES: z.coerce.number().positive().default(60),
  STORE: z.enum(["firestore", "memory"]).default("firestore"),
});

export type AppConfig = {
  appOrigin: string;
  appHost: string;
  allowedEmails: string[];
  googleClientId: string;
  googleClientSecret: string;
  tickAudience: string;
  invokerEmail: string;
  sessionAbsoluteMs: number;
  sessionIdleMs: number;
  preAuthMs: number;
  store: "firestore" | "memory";
  isDev: boolean;
};

export function parseConfig(env: Record<string, string | undefined>): AppConfig {
  const e = schema.parse(env);
  const origin = new URL(e.APP_ORIGIN);
  return {
    appOrigin: e.APP_ORIGIN,
    appHost: origin.host,
    allowedEmails: parseAllowlist(e.ALLOWED_EMAILS),
    googleClientId: e.GOOGLE_CLIENT_ID,
    googleClientSecret: e.GOOGLE_CLIENT_SECRET,
    tickAudience: e.TICK_AUDIENCE,
    invokerEmail: e.INVOKER_SA_EMAIL.toLowerCase(),
    sessionAbsoluteMs: e.SESSION_ABSOLUTE_HOURS * 3600_000,
    sessionIdleMs: e.SESSION_IDLE_MINUTES * 60_000,
    preAuthMs: 10 * 60_000,
    store: e.STORE,
    isDev: env.NODE_ENV === "development",
  };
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
