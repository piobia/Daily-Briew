import { anthropicSuggestCall, type SuggestCall } from "./commands/suggest";
import type { AudioDeps } from "./audio/generate";
import { speechifySynth } from "./audio/speechify";
import { GcsAudioStorage, type AudioStorage } from "./audio/storage";
import { googleOAuth, type GoogleOAuth } from "./auth/google";
import { microsoftOAuth, type MicrosoftOAuth } from "./auth/microsoft";
import { anthropicModelCall } from "./brief/model";
import { anthropicTranslateCall, type TranslateCall } from "./brief/translate";
import type { GenerateDeps } from "./brief/generate";
import type { AppConfig } from "./config";
import { kmsForUser } from "./crypto";
import { ownerOf } from "./store/hub";
import type { Stores } from "./store/types";
import { webPushSender, type PushSender } from "./push";
import { cloudTasksEnqueue, type Enqueue } from "./tasks";
import { googleExecutor, type Executor, type GuestEvent } from "./commands/actions";
import { createInvites } from "./meeting/invites";
import { getHub } from "./store";
import { quotaFor } from "./quota";
import type { ProviderDeps } from "./providers";
import { anthropicCommandCall, type CommandModelCall } from "./commands/run";
import { googleTranscribe, type Transcribe } from "./speech/stt";
import { anthropicTextCall, type TextCall } from "./meeting/note";
import { anthropicExtractCall, type ExtractCall } from "./meeting/mail-events";

/**
 * Klienci OAuth są tworzeni raz na instancję: pamięć access tokenów (lib/accounts/access.ts)
 * jest przypisana do obiektu klienta, więc nowy obiekt przy każdym żądaniu ją zerował.
 */
let oauthClients: { key: string; google: GoogleOAuth; microsoft: MicrosoftOAuth | null } | null = null;
export function oauthClientsFor(cfg: AppConfig) {
  const key = JSON.stringify([cfg.googleClientId, cfg.googleClientSecret, cfg.microsoft]);
  if (oauthClients?.key !== key) {
    oauthClients = {
      key,
      google: googleOAuth(cfg.googleClientId, cfg.googleClientSecret),
      microsoft: cfg.microsoft ? microsoftOAuth(cfg.microsoft.clientId, cfg.microsoft.clientSecret) : null,
    };
  }
  return oauthClients;
}

/** Zależności kodu, który rozmawia z Google i Microsoft w imieniu kont danych. */
export function dataDeps(cfg: AppConfig, stores: Stores): ProviderDeps {
  const { google, microsoft } = oauthClientsFor(cfg);
  return { kms: kmsForUser(ownerOf(stores)), google, microsoft, accounts: stores.accounts, fetcher: fetch as typeof fetch };
}

let overrides: {
  generate?: Partial<GenerateDeps>;
  enqueue?: Enqueue | null;
  push?: PushSender | null;
  audio?: AudioDeps | null;
  commandModel?: CommandModelCall | null;
  executor?: Executor;
  data?: ProviderDeps;
  transcribe?: Transcribe | null;
  translate?: TranslateCall | null;
  suggest?: SuggestCall | null;
  note?: TextCall | null;
  extract?: ExtractCall | null;
} = {};
/** Tylko dla testów: podstawienie modelu i kolejki. */
export function setBriefDepsForTests(o: typeof overrides) {
  overrides = o;
}

export function generateDeps(cfg: AppConfig, stores: Stores): GenerateDeps {
  return {
    stores,
    data: dataDeps(cfg, stores),
    modelCall: cfg.anthropicApiKey ? anthropicModelCall(cfg.anthropicApiKey) : null,
    push: pushSender(cfg),
    audio: audioDeps(cfg),
    quota: quotaFor(getHub().global, ownerOf(stores)),
    ...overrides.generate,
  };
}

/** Kolejka Cloud Tasks albo null, gdy nie jest skonfigurowana (wtedy generujemy w żądaniu). */
export function briefEnqueue(cfg: AppConfig): Enqueue | null {
  if ("enqueue" in overrides) return overrides.enqueue ?? null;
  if (!cfg.tasksQueue || !cfg.gcpProject || !cfg.tickAudience || !cfg.invokerEmail) return null;
  return cloudTasksEnqueue({
    project: cfg.gcpProject,
    region: cfg.gcpRegion,
    queue: cfg.tasksQueue,
    targetOrigin: cfg.tickAudience,
    invokerEmail: cfg.invokerEmail,
  });
}

/** Wysyłka Web Push albo null, gdy klucze VAPID nie są ustawione. */
export function pushSender(cfg: AppConfig): PushSender | null {
  if ("push" in overrides) return overrides.push ?? null;
  return cfg.vapid ? webPushSender(cfg.vapid, cfg.appOrigin) : null;
}

/** Speechify + bucket nagrań albo null, gdy klucz Speechify nie jest ustawiony. */
export function audioDeps(cfg: AppConfig): AudioDeps | null {
  if ("audio" in overrides) return overrides.audio ?? null;
  if (!cfg.speechifyApiKey || !cfg.audioBucket) return null;
  return { synth: speechifySynth(cfg.speechifyApiKey, cfg.speechifyBaseUrl), storage: audioStorage(cfg)! };
}

let storageInstance: GcsAudioStorage | null = null;
/** Odczyt nagrań działa też bez klucza Speechify (starsze briefy). */
export function audioStorage(cfg: AppConfig): AudioStorage | null {
  if ("audio" in overrides) return overrides.audio?.storage ?? null;
  if (!cfg.audioBucket) return null;
  storageInstance ??= new GcsAudioStorage(cfg.audioBucket);
  return storageInstance;
}

/** Komendy głosowe: Claude z narzędziami albo null bez klucza Anthropic. */
export function commandDeps(cfg: AppConfig, stores: Stores) {
  const modelCall = "commandModel" in overrides ? (overrides.commandModel ?? null) : cfg.anthropicApiKey ? anthropicCommandCall(cfg.anthropicApiKey) : null;
  if (!modelCall) return null;
  return { stores, data: overrides.data ?? dataDeps(cfg, stores), modelCall };
}

/** Wykonawca potwierdzonych akcji (Kalendarz, wersje robocze Gmaila). */
export function actionExecutor(cfg: AppConfig, stores: Stores, uid: string | null = null): Executor {
  if (overrides.executor) return overrides.executor;
  // Goście, którzy mają aplikację, dostają zaproszenie w „Zaproszeniach” (ze strony organizatora: uid z sesji).
  const hooks = uid ? { guestEvent: (e: GuestEvent) => createInvites({ hub: getHub(), push: pushSender(cfg), now: new Date() }, { uid, stores }, e) } : {};
  return googleExecutor(stores, overrides.data ?? dataDeps(cfg, stores), audioStorage(cfg), hooks);
}

let transcribeInstance: Transcribe | null = null;
/** Speech-to-Text w projekcie GCP; null lokalnie bez projektu. */
export function transcriber(cfg: AppConfig): Transcribe | null {
  if ("transcribe" in overrides) return overrides.transcribe ?? null;
  if (!cfg.gcpProject) return null;
  transcribeInstance ??= googleTranscribe(cfg.gcpProject);
  return transcribeInstance;
}

/** Tłumaczenie briefu na angielski (Claude) albo null bez klucza Anthropic. */
export function translateCall(cfg: AppConfig): TranslateCall | null {
  if ("translate" in overrides) return overrides.translate ?? null;
  return cfg.anthropicApiKey ? anthropicTranslateCall(cfg.anthropicApiKey) : null;
}

/** Propozycje wpisów do kalendarza z maila; null bez klucza Anthropic. */
export function suggestCall(cfg: AppConfig): SuggestCall | null {
  if ("suggest" in overrides) return overrides.suggest ?? null;
  return cfg.anthropicApiKey ? anthropicSuggestCall(cfg.anthropicApiKey) : null;
}

/** Notatka przed spotkaniem; null bez klucza Anthropic (wtedy notatkę składa kod). */
export function noteCall(cfg: AppConfig): TextCall | null {
  if ("note" in overrides) return overrides.note ?? null;
  return cfg.anthropicApiKey ? anthropicTextCall(cfg.anthropicApiKey) : null;
}

/** Wyłuskiwanie wydarzeń z maili (sekcja „Z maili”); null bez klucza Anthropic. */
export function extractCall(cfg: AppConfig): ExtractCall | null {
  if ("extract" in overrides) return overrides.extract ?? null;
  return cfg.anthropicApiKey ? anthropicExtractCall(cfg.anthropicApiKey) : null;
}
