import { Firestore } from "@google-cloud/firestore";
import { getConfig } from "../config";
import { gcpKms, localKms, type Kms } from "./kms";
import { FirestoreUserKeyStore, MemoryUserKeyStore, UserKeyring, userKms } from "./user-keys";

let kms: Kms | null = null;
export function getKms(): Kms {
  if (!kms) {
    const cfg = getConfig();
    kms = cfg.localKmsKey ? localKms(Buffer.from(cfg.localKmsKey, "base64")) : gcpKms(cfg.kmsKeyName);
  }
  return kms;
}
export function setKmsForTests(k: Kms | null) {
  kms = k;
  keyring = undefined;
}

let keyring: UserKeyring | null | undefined;
/**
 * Klucze użytkowników albo null, gdy nie są skonfigurowane (brak bazy „keys” i klucza KMS „user-keys”):
 * wtedy tokeny szyfrujemy jak dotąd, bezpośrednio kluczem KMS.
 */
export function getKeyring(): UserKeyring | null {
  if (keyring === undefined) {
    const cfg = getConfig();
    if (cfg.localKmsKey && cfg.store === "memory") keyring = new UserKeyring(new MemoryUserKeyStore(), getKms());
    else if (cfg.keysDatabase && cfg.userKeysKmsKey)
      keyring = new UserKeyring(new FirestoreUserKeyStore(new Firestore({ databaseId: cfg.keysDatabase, ignoreUndefinedProperties: true })), gcpKms(cfg.userKeysKmsKey));
    else keyring = null;
  }
  return keyring;
}
export function setKeyringForTests(k: UserKeyring | null | undefined) {
  keyring = k;
}

/** Kms do tokenów konkretnego użytkownika (uid z sesji). Bez kluczy użytkowników: zwykły KMS. */
export function kmsForUser(uid: string | null): Kms {
  const ring = getKeyring();
  return ring && uid ? userKms(ring, uid, getKms()) : getKms();
}
