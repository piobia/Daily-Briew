import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { EncryptedToken } from "../store/types";
import type { Kms } from "./kms";

/**
 * Szyfrowanie kopertowe refresh tokenu:
 * - losowy klucz danych (DEK, 256 bitów) szyfruje token lokalnie AES-256-GCM,
 * - identyfikator konta jest danymi dodatkowymi (AAD), więc szyfrogramu nie da się przenieść na inne konto,
 * - DEK jest opakowany kluczem Cloud KMS; w bazie leży tylko szyfrogram.
 */
export async function encryptToken(kms: Kms, plaintext: string, accountId: string): Promise<EncryptedToken> {
  const dek = randomBytes(32);
  try {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", dek, iv);
    c.setAAD(Buffer.from(accountId));
    const ct = Buffer.concat([c.update(plaintext, "utf8"), c.final()]);
    const { wrappedDek, keyVersion } = await kms.wrap(dek, accountId);
    return {
      ciphertext: ct.toString("base64"),
      iv: iv.toString("base64"),
      tag: c.getAuthTag().toString("base64"),
      wrappedDek,
      keyVersion,
    };
  } finally {
    dek.fill(0);
  }
}

export async function decryptToken(kms: Kms, token: EncryptedToken, accountId: string): Promise<string> {
  const dek = await kms.unwrap(token.wrappedDek, accountId, token.keyVersion);
  try {
    const d = createDecipheriv("aes-256-gcm", dek, Buffer.from(token.iv, "base64"));
    d.setAAD(Buffer.from(accountId));
    d.setAuthTag(Buffer.from(token.tag, "base64"));
    return Buffer.concat([d.update(Buffer.from(token.ciphertext, "base64")), d.final()]).toString("utf8");
  } finally {
    dek.fill(0);
  }
}
