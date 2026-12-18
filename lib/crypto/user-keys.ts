import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { Firestore } from "@google-cloud/firestore";
import type { Kms } from "./kms";

/**
 * Klucz każdego użytkownika (etap 2b). Losowy klucz 256 bitów, opakowany kluczem Cloud KMS „user-keys”
 * (AAD = identyfikator użytkownika) i zapisany w OSOBNEJ bazie Firestore „keys”. Klucz użytkownika
 * opakowuje klucze danych jego tokenów. Usunięcie klucza = wszystkie tokeny tej osoby stają się
 * nieczytelne (kryptograficzne usunięcie przy kasowaniu konta, etap 8).
 */
export type UserKeyRecord = { wrapped: string; keyVersion: string; createdAt: Date };

export interface UserKeyStore {
  get(uid: string): Promise<UserKeyRecord | null>;
  /** Tworzy tylko, gdy klucza nie ma. false = ktoś inny zdążył pierwszy. */
  create(uid: string, rec: UserKeyRecord): Promise<boolean>;
  /** Usunięcie konta: bez klucza tokeny tej osoby są nie do odczytania. */
  delete(uid: string): Promise<void>;
}

export class FirestoreUserKeyStore implements UserKeyStore {
  constructor(private db: Firestore) {}
  async get(uid: string) {
    const snap = await this.db.collection("userKeys").doc(uid).get();
    if (!snap.exists) return null;
    const d = snap.data()!;
    return { wrapped: d.wrapped, keyVersion: d.keyVersion, createdAt: d.createdAt?.toDate?.() ?? new Date(0) };
  }
  async create(uid: string, rec: UserKeyRecord) {
    try {
      await this.db.collection("userKeys").doc(uid).create(rec);
      return true;
    } catch (e) {
      if ((e as { code?: number }).code === 6) return false; // ALREADY_EXISTS
      throw e;
    }
  }
  async delete(uid: string) {
    await this.db.collection("userKeys").doc(uid).delete();
  }
}

export class MemoryUserKeyStore implements UserKeyStore {
  readonly data = new Map<string, UserKeyRecord>();
  async get(uid: string) {
    return this.data.get(uid) ?? null;
  }
  async create(uid: string, rec: UserKeyRecord) {
    if (this.data.has(uid)) return false;
    this.data.set(uid, rec);
    return true;
  }
  async delete(uid: string) {
    this.data.delete(uid);
  }
}

const CACHE_MS = 5 * 60_000;
const aadFor = (uid: string) => `user-key:${uid}`;

/** Odczyt (i przy pierwszym użyciu utworzenie) klucza użytkownika. Klucz trzymany w pamięci najwyżej 5 minut. */
export class UserKeyring {
  private cache = new Map<string, { key: Buffer; until: number }>();
  constructor(
    private store: UserKeyStore,
    private kms: Kms,
  ) {}

  async keyFor(uid: string, now = Date.now()): Promise<Buffer> {
    const hit = this.cache.get(uid);
    if (hit && hit.until > now) return hit.key;
    let rec = await this.store.get(uid);
    if (!rec) {
      const fresh = randomBytes(32);
      const { wrappedDek, keyVersion } = await this.kms.wrap(fresh, aadFor(uid));
      fresh.fill(0);
      await this.store.create(uid, { wrapped: wrappedDek, keyVersion, createdAt: new Date(now) });
      rec = await this.store.get(uid);
      if (!rec) throw new Error("user-key-missing");
    }
    const key = await this.kms.unwrap(rec.wrapped, aadFor(uid));
    if (key.length !== 32) throw new Error("user-key-length");
    this.cache.set(uid, { key, until: now + CACHE_MS });
    return key;
  }

  /** Kryptograficzne usunięcie przy kasowaniu konta: klucz znika z bazy i z pamięci. */
  async destroy(uid: string): Promise<void> {
    this.cache.get(uid)?.key.fill(0);
    this.cache.delete(uid);
    await this.store.delete(uid);
  }
}

/** Oznaczenie tokenów, których klucz danych jest opakowany kluczem użytkownika. */
export const USER_KEY_VERSION = "uk1";

/**
 * Kms dla jednego użytkownika: nowe klucze danych opakowuje kluczem użytkownika
 * (AAD = użytkownik + konto, więc tokenu nie da się przenieść do innej osoby ani konta).
 * Stare tokeny (opakowane bezpośrednio w KMS) nadal odczytuje przez `legacy`.
 */
export function userKms(keyring: UserKeyring, uid: string, legacy: Kms): Kms {
  const aad = (a: string) => Buffer.from(`${uid}|${a}`);
  return {
    userBound: true,
    async wrap(dek, a) {
      const key = await keyring.keyFor(uid);
      const iv = randomBytes(12);
      const c = createCipheriv("aes-256-gcm", key, iv);
      c.setAAD(aad(a));
      const ct = Buffer.concat([c.update(dek), c.final()]);
      return { wrappedDek: Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64"), keyVersion: USER_KEY_VERSION };
    },
    async unwrap(wrapped, a, keyVersion) {
      if (keyVersion !== USER_KEY_VERSION) return legacy.unwrap(wrapped, a, keyVersion);
      const key = await keyring.keyFor(uid);
      const raw = Buffer.from(wrapped, "base64");
      const d = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
      d.setAAD(aad(a));
      d.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([d.update(raw.subarray(28)), d.final()]);
    },
  };
}
