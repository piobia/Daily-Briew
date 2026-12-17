import type { DataHub, DataLayout, GlobalPasskeyStore, GlobalStores, MeetingIndexStore, MeetingStore, PasskeyStore, Stores, UserRecord } from "./types";

/** W układzie „legacy” (stare kolekcje) dane ma tylko właściciel; każdy inny użytkownik dostaje odmowę. */
export class NoUserSpaceError extends Error {
  constructor() {
    super("no-user-space");
    this.name = "NoUserSpaceError";
  }
}

/**
 * Widok passkeyów jednego użytkownika na wspólnej kolekcji. Odczyt i zapis cudzego passkeya
 * są niemożliwe. includeLegacy: passkeye bez właściciela (sprzed migracji) należą do właściciela aplikacji.
 */
export function scopedPasskeys(global: GlobalPasskeyStore, uid: string, includeLegacy: boolean): PasskeyStore {
  const mine = (p: { uid?: string } | null) => !!p && (p.uid === uid || (includeLegacy && !p.uid));
  return {
    list: () => global.listFor(uid, includeLegacy),
    async get(id) {
      const p = await global.get(id);
      return mine(p) ? p : null;
    },
    add: (rec) => global.add({ ...rec, uid }),
    async updateCounter(id, counter) {
      if (mine(await global.get(id))) await global.updateCounter(id, counter);
    },
  };
}

/**
 * Prośby o spotkanie: każdy zapis dopisuje też skrót tokenu do wspólnego indeksu (token → użytkownik),
 * żeby publiczna strona spotkania wiedziała, w czyich danych szukać. Sam indeks nie zawiera treści prośby.
 */
export function indexedMeetings(store: MeetingStore, index: MeetingIndexStore, uid: string): MeetingStore {
  return {
    list: () => store.list(),
    get: (id) => store.get(id),
    update: (id, patch) => store.update(id, patch),
    delete: (id) => store.delete(id),
    async put(rec) {
      await index.put(rec.id, uid, rec.expireAt);
      await store.put(rec);
    },
  };
}

/** Czyje są te magazyny (do wyboru klucza szyfrowania tokenów). Ustawiane wyłącznie przez forUser. */
const owners = new WeakMap<Stores, string>();
export function ownerOf(stores: Stores): string | null {
  return owners.get(stores) ?? null;
}

const USER_CACHE_MS = 60_000;

/**
 * Wspólna logika dla Firestore i pamięci: układ danych z meta/layout (z pamięcią podręczną),
 * a gdy go nie ma, z ustawienia środowiska. Magazyny buduje `make`.
 */
export function layeredHub(
  global: GlobalStores,
  opts: { defaultLayout: DataLayout; layoutCacheMs?: number },
  make: (uid: string, layout: DataLayout, user: UserRecord) => Stores,
): DataHub {
  const cacheMs = opts.layoutCacheMs ?? 30_000;
  let layout: { value: DataLayout; until: number } | null = null;
  const users = new Map<string, { rec: UserRecord; until: number }>();

  async function currentLayout(): Promise<DataLayout> {
    if (layout && layout.until > Date.now()) return layout.value;
    const value = (await global.layout.get()) ?? opts.defaultLayout;
    layout = { value, until: Date.now() + cacheMs };
    return value;
  }

  async function user(uid: string): Promise<UserRecord> {
    const hit = users.get(uid);
    if (hit && hit.until > Date.now()) return hit.rec;
    const rec = await global.users.get(uid);
    if (!rec) throw new NoUserSpaceError();
    users.set(uid, { rec, until: Date.now() + USER_CACHE_MS });
    return rec;
  }

  return {
    global,
    async forUser(uid) {
      if (!uid) throw new NoUserSpaceError();
      const [l, u] = await Promise.all([currentLayout(), user(uid)]);
      if (l === "legacy" && u.role !== "owner") throw new NoUserSpaceError();
      const stores = make(uid, l, u);
      const scoped = { ...stores, meetings: indexedMeetings(stores.meetings, global.meetingIndex, uid) };
      owners.set(scoped, uid);
      return scoped;
    },
  };
}
