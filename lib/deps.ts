import { googleOAuth } from "./auth/google";
import type { AppConfig } from "./config";
import { getKms } from "./crypto";
import type { Stores } from "./store/types";

/** Zależności kodu, który rozmawia z Google w imieniu kont danych. */
export function dataDeps(cfg: AppConfig, stores: Stores) {
  return { kms: getKms(), google: googleOAuth(cfg.googleClientId, cfg.googleClientSecret), accounts: stores.accounts, fetcher: fetch };
}
