import { getConfig } from "../config";
import { firestoreHub } from "./firestore";
import { memoryHub, singleSpaceHub } from "./memory";
import type { DataHub, Stores } from "./types";

let hub: DataHub | null = null;

/**
 * Jedyne wejście do danych. Magazyny użytkownika: `getHub().forUser(uid)` z uid z sesji
 * (lib/guard.ts, lib/page-session.ts) albo z zadania podpisanego przez Google (harmonogram).
 */
export function getHub(): DataHub {
  if (!hub) {
    const cfg = getConfig();
    hub = cfg.store === "memory" ? memoryHub(cfg.dataLayoutDefault) : firestoreHub(undefined, { defaultLayout: cfg.dataLayoutDefault });
  }
  return hub;
}

export function setHubForTests(h: DataHub | null) {
  hub = h;
}

/** Stare testy jednego użytkownika: te same magazyny dla każdego użytkownika. */
export function setStoresForTests(s: Stores | null) {
  hub = s ? singleSpaceHub(s) : null;
}
