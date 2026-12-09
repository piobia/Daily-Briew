import { googleOAuth } from "./auth/google";
import { anthropicModelCall } from "./brief/model";
import type { GenerateDeps } from "./brief/generate";
import type { AppConfig } from "./config";
import { getKms } from "./crypto";
import type { Stores } from "./store/types";
import { webPushSender, type PushSender } from "./push";
import { cloudTasksEnqueue, type Enqueue } from "./tasks";

/** Zależności kodu, który rozmawia z Google w imieniu kont danych. */
export function dataDeps(cfg: AppConfig, stores: Stores) {
  return { kms: getKms(), google: googleOAuth(cfg.googleClientId, cfg.googleClientSecret), accounts: stores.accounts, fetcher: fetch };
}

let overrides: { generate?: Partial<GenerateDeps>; enqueue?: Enqueue | null; push?: PushSender | null } = {};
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
