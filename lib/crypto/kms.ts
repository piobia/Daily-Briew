import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { GoogleAuth } from "google-auth-library";

/**
 * Opakowywanie klucza danych (DEK). W chmurze robi to Cloud KMS: klucz główny
 * nigdy nie opuszcza KMS. Lokalnie (npm run dev, testy) można użyć klucza z env.
 */
export interface Kms {
  wrap(dek: Buffer, aad: string): Promise<{ wrappedDek: string; keyVersion: string }>;
  /** keyVersion: z zapisanego tokenu; pozwala odróżnić klucze użytkownika od kluczy KMS. */
  unwrap(wrappedDek: string, aad: string, keyVersion?: string): Promise<Buffer>;
  /** true: nowe tokeny są opakowane kluczem użytkownika (etap 2b). */
  readonly userBound?: boolean;
}

const KMS_API = "https://cloudkms.googleapis.com/v1";

export function gcpKms(keyName: string, auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/cloudkms"] })): Kms {
  async function call<T>(op: "encrypt" | "decrypt", data: Record<string, string>): Promise<T> {
    const client = await auth.getClient();
    const res = await client.request<T>({ url: `${KMS_API}/${keyName}:${op}`, method: "POST", data });
    return res.data;
  }
  return {
    async wrap(dek, aad) {
      const r = await call<{ name: string; ciphertext: string }>("encrypt", {
        plaintext: dek.toString("base64"),
        additionalAuthenticatedData: Buffer.from(aad).toString("base64"),
      });
      return { wrappedDek: r.ciphertext, keyVersion: r.name };
    },
    async unwrap(wrappedDek, aad) {
      const r = await call<{ plaintext: string }>("decrypt", {
        ciphertext: wrappedDek,
        additionalAuthenticatedData: Buffer.from(aad).toString("base64"),
      });
      return Buffer.from(r.plaintext, "base64");
    },
  };
}

/** Lokalny odpowiednik KMS: AES-256-GCM z kluczem 32 bajtów. Tylko praca lokalna i testy. */
export function localKms(masterKey: Buffer): Kms {
  if (masterKey.length !== 32) throw new Error("local-kms-key-length");
  return {
    async wrap(dek, aad) {
      const iv = randomBytes(12);
      const c = createCipheriv("aes-256-gcm", masterKey, iv);
      c.setAAD(Buffer.from(aad));
      const ct = Buffer.concat([c.update(dek), c.final()]);
      return { wrappedDek: Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64"), keyVersion: "local" };
    },
    async unwrap(wrappedDek, aad) {
      const raw = Buffer.from(wrappedDek, "base64");
      const d = createDecipheriv("aes-256-gcm", masterKey, raw.subarray(0, 12));
      d.setAAD(Buffer.from(aad));
      d.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([d.update(raw.subarray(28)), d.final()]);
    },
  };
}
