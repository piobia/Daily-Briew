/**
 * Krótka pamięć list wydarzeń dla kontekstu asystenta (w pamięci procesu serwera).
 * Każda kolejna komenda w rozmowie nie czeka już na Kalendarz Google. Każdy zapis
 * do kalendarza przez aplikację czyści pamięć; zmiany zrobione poza aplikacją
 * są widoczne najpóźniej po `TTL_MS`. Narzędzia (list_events itd.) zawsze pytają Google.
 */
const TTL_MS = 60_000;
const MAX_ENTRIES = 50;

let version = 0;
const cache = new Map<string, { at: number; version: number; value: unknown }>();

/** Zapis do kalendarza (wywołuje googleWrite): stare listy przestają obowiązywać. */
export function calendarChanged() {
  version++;
  cache.clear();
}

export async function cachedList<T>(key: string, load: () => Promise<T>, now = Date.now()): Promise<T> {
  const hit = cache.get(key);
  if (hit && hit.version === version && now - hit.at < TTL_MS) return hit.value as T;
  const v = version;
  const value = await load();
  // W trakcie pobierania był zapis: nie zapamiętujemy starej listy.
  if (v === version) {
    if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
    cache.set(key, { at: now, version: v, value });
  }
  return value;
}
