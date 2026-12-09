import { Firestore, Timestamp } from "@google-cloud/firestore";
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

/** Zamienia Timestampy Firestore z powrotem na Date (rekurencyjnie, płytko po obiektach). */
function revive<T>(value: unknown): T {
  if (value instanceof Timestamp) return value.toDate() as T;
  if (Array.isArray(value)) return value.map((v) => revive(v)) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = revive(v);
    return out as T;
  }
  return value as T;
}

class FirestoreSessionStore implements SessionStore {
  constructor(private db: Firestore) {}
  private ref(hash: string) {
    return this.db.collection("sessions").doc(hash);
  }
  async get(hash: string) {
    const snap = await this.ref(hash).get();
    return snap.exists ? revive<SessionRecord>(snap.data()) : null;
  }
  async create(hash: string, rec: SessionRecord) {
    await this.ref(hash).create(rec);
  }
  async update(hash: string, patch: Partial<SessionRecord>) {
    await this.ref(hash).update(patch);
  }
  async delete(hash: string) {
    await this.ref(hash).delete();
  }
}

class FirestorePasskeyStore implements PasskeyStore {
  constructor(private db: Firestore) {}
  private col() {
    return this.db.collection("passkeys");
  }
  async list() {
    const snap = await this.col().get();
    return snap.docs.map((d) => revive<PasskeyRecord>(d.data()));
  }
  async get(id: string) {
    const snap = await this.col().doc(id).get();
    return snap.exists ? revive<PasskeyRecord>(snap.data()) : null;
  }
  async add(rec: PasskeyRecord) {
    await this.col().doc(rec.id).create(rec);
  }
  async updateCounter(id: string, counter: number) {
    await this.col().doc(id).update({ counter });
  }
}

class FirestoreAccountStore implements AccountStore {
  constructor(private db: Firestore) {}
  private col() {
    return this.db.collection("accounts");
  }
  async list() {
    const snap = await this.col().orderBy("createdAt").get();
    return snap.docs.map((d) => revive<AccountRecord>(d.data()));
  }
  async get(id: string) {
    const snap = await this.col().doc(id).get();
    return snap.exists ? revive<AccountRecord>(snap.data()) : null;
  }
  async put(rec: AccountRecord) {
    await this.col().doc(rec.id).set(rec);
  }
  async update(id: string, patch: Partial<AccountRecord>) {
    await this.col().doc(id).update(patch);
  }
  async delete(id: string) {
    await this.col().doc(id).delete();
  }
}

class FirestoreSettingsStore implements SettingsStore {
  constructor(private db: Firestore) {}
  private ref() {
    return this.db.collection("config").doc("settings");
  }
  async get(): Promise<Settings> {
    const snap = await this.ref().get();
    const data = snap.exists ? revive<Partial<Settings>>(snap.data()) : {};
    return {
      ...DEFAULT_SETTINGS,
      ...data,
      exclusions: { ...DEFAULT_SETTINGS.exclusions, ...(data.exclusions ?? {}) },
    };
  }
  async put(s: Settings) {
    // merge: w tym samym dokumencie kolejne etapy dopiszą swoje pola (model, głos, retencja).
    await this.ref().set(s, { merge: true });
  }
}

let db: Firestore | null = null;
export function firestore(): Firestore {
  // Projekt i dane logowania pochodzą z Cloud Run (ADC) albo z emulatora
  // (FIRESTORE_EMULATOR_HOST + GCLOUD_PROJECT) przy pracy lokalnej.
  if (!db) db = new Firestore({ ignoreUndefinedProperties: true });
  return db;
}

export function firestoreStores(instance: Firestore = firestore()): Stores {
  return {
    sessions: new FirestoreSessionStore(instance),
    passkeys: new FirestorePasskeyStore(instance),
    accounts: new FirestoreAccountStore(instance),
    settings: new FirestoreSettingsStore(instance),
  };
}
