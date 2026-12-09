import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptToken, encryptToken } from "@/lib/crypto/envelope";
import { localKms } from "@/lib/crypto/kms";

const kms = localKms(randomBytes(32));
const SECRET = "1//0refresh-token-value";

describe("szyfrowanie kopertowe refresh tokenu", () => {
  it("szyfruje i odszyfrowuje dla tego samego konta", async () => {
    const enc = await encryptToken(kms, SECRET, "konto-a");
    expect(await decryptToken(kms, enc, "konto-a")).toBe(SECRET);
  });

  it("zapisany rekord nie zawiera tokenu jawnym tekstem", async () => {
    const enc = await encryptToken(kms, SECRET, "konto-a");
    expect(JSON.stringify(enc)).not.toContain(SECRET);
    expect(JSON.stringify(enc)).not.toContain(Buffer.from(SECRET).toString("base64"));
  });

  it("każde szyfrowanie ma nowy klucz danych i IV", async () => {
    const a = await encryptToken(kms, SECRET, "konto-a");
    const b = await encryptToken(kms, SECRET, "konto-a");
    expect(a.wrappedDek).not.toBe(b.wrappedDek);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
  });

  it("AAD: szyfrogramu nie da się przenieść na inne konto", async () => {
    const enc = await encryptToken(kms, SECRET, "konto-a");
    await expect(decryptToken(kms, enc, "konto-b")).rejects.toThrow();
  });

  it("zmieniony szyfrogram albo tag jest odrzucany", async () => {
    const enc = await encryptToken(kms, SECRET, "konto-a");
    const ct = Buffer.from(enc.ciphertext, "base64");
    ct[0] ^= 1;
    await expect(decryptToken(kms, { ...enc, ciphertext: ct.toString("base64") }, "konto-a")).rejects.toThrow();
    const tag = Buffer.from(enc.tag, "base64");
    tag[0] ^= 1;
    await expect(decryptToken(kms, { ...enc, tag: tag.toString("base64") }, "konto-a")).rejects.toThrow();
  });

  it("inny klucz główny nie odszyfruje klucza danych", async () => {
    const enc = await encryptToken(kms, SECRET, "konto-a");
    await expect(decryptToken(localKms(randomBytes(32)), enc, "konto-a")).rejects.toThrow();
  });
});
