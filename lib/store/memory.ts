import {
  DEFAULT_SETTINGS,
  type AccountRecord,
  type AccountStore,
  type PasskeyRecord,
  type PasskeyStore,
  type SessionRecord,
  type SessionStore,
  type Settings,
  type SettingsStore,
  type Stores,
} from "./types";

/** Magazyn w pamięci: testy i szybki podgląd UI bez emulatora. */
export class MemorySessionStore implements SessionStore {
  readonly data = new Map<string, SessionRecord>();
  async get(hash: string) {
    const r = this.data.get(hash);
    return r ? structuredClone(r) : null;
  }
  async create(hash: string, rec: SessionRecord) {
    if (this.data.has(hash)) throw new Error("exists");
    this.data.set(hash, structuredClone(rec));
  }
  async update(hash: string, patch: Partial<SessionRecord>) {
    const r = this.data.get(hash);
    if (!r) throw new Error("not-found");
    this.data.set(hash, { ...r, ...structuredClone(patch) });
  }
  async delete(hash: string) {
    this.data.delete(hash);
  }
}

export class MemoryPasskeyStore implements PasskeyStore {
  readonly data = new Map<string, PasskeyRecord>();
  async list() {
    return [...this.data.values()].map((r) => structuredClone(r));
  }
  async get(id: string) {
    const r = this.data.get(id);
    return r ? structuredClone(r) : null;
  }
  async add(rec: PasskeyRecord) {
    this.data.set(rec.id, structuredClone(rec));
  }
  async updateCounter(id: string, counter: number) {
    const r = this.data.get(id);
    if (r) r.counter = counter;
  }
}

export class MemoryAccountStore implements AccountStore {
  readonly data = new Map<string, AccountRecord>();
  async list() {
    return [...this.data.values()].map((r) => structuredClone(r)).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }
  async get(id: string) {
    const r = this.data.get(id);
    return r ? structuredClone(r) : null;
  }
  async put(rec: AccountRecord) {
    this.data.set(rec.id, structuredClone(rec));
  }
  async update(id: string, patch: Partial<AccountRecord>) {
    const r = this.data.get(id);
    if (!r) throw new Error("not-found");
    this.data.set(id, { ...r, ...structuredClone(patch) });
  }
  async delete(id: string) {
    this.data.delete(id);
  }
}

export class MemorySettingsStore implements SettingsStore {
  value: Settings = structuredClone(DEFAULT_SETTINGS);
  async get() {
    return structuredClone(this.value);
  }
  async put(s: Settings) {
    this.value = structuredClone(s);
  }
}

export function memoryStores(): Stores {
  return {
    sessions: new MemorySessionStore(),
    passkeys: new MemoryPasskeyStore(),
    accounts: new MemoryAccountStore(),
    settings: new MemorySettingsStore(),
  };
}
