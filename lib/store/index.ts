import { getConfig } from "../config";
import { firestoreStores } from "./firestore";
import { memoryStores } from "./memory";
import type { Stores } from "./types";

let stores: Stores | null = null;
export function getStores(): Stores {
  if (!stores) stores = getConfig().store === "memory" ? memoryStores() : firestoreStores();
  return stores;
}
export function setStoresForTests(s: Stores | null) {
  stores = s;
}
