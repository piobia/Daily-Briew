import { beforeEach, describe, expect, it } from "vitest";
import { accountIdFor, DATA_SCOPES, finishConnect, startConnect } from "@/lib/accounts/connect";
import { decryptToken } from "@/lib/crypto/envelope";
import { memoryStores } from "@/lib/store/memory";
import type { Stores } from "@/lib/store/types";
import { fakeFetch, fakeGoogle, testKms } from "../fakes";
import { fullSession, testConfig } from "../helpers";

const cfg = testConfig();
const kms = testKms();
const calendarsFetch = fakeFetch([
  [
    /calendarList/,
    {
      items: [
        { id: "primary@x", summary: "Główny", primary: true, accessRole: "owner" },
        { id: "swieta", summary: "Święta", accessRole: "reader" },
      ],
    },
  ],
]);

describe("podłączanie konta danych", () => {
  let stores: Stores;
  let s: Awaited<ReturnType<typeof fullSession>>;
  let google: ReturnType<typeof fakeGoogle>;

  async function begin() {
    const url = new URL(await startConnect(stores.sessions, cfg, s.hash, "biuro@certisec.net"));
    const session = (await stores.sessions.get(s.hash))!;
    google.nonce = session.oauth!.nonce;
    return { url, session, state: session.oauth!.state };
  }
  const finish = (session: Awaited<ReturnType<typeof begin>>["session"], state: string | null, code: string | null = "kod", now?: Date) =>
    finishConnect({ stores, cfg, google, kms, fetcher: calendarsFetch }, { hash: s.hash, session, code, state }, now);

  beforeEach(async () => {
    stores = memoryStores();
    s = await fullSession(stores, cfg);
    google = fakeGoogle();
  });

  it("adres zgody prosi o dostęp offline, zgodę i tylko odczyt + kalendarz, z PKCE", async () => {
    const { url } = await begin();
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("consent select_account");
    expect(url.searchParams.get("include_granted_scopes")).toBe("false");
    expect(url.searchParams.get("scope")!.split(" ")).toEqual(DATA_SCOPES);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("login_hint")).toBe("biuro@certisec.net");
    expect(url.searchParams.get("scope")).not.toContain("gmail.send");
    expect(url.searchParams.get("scope")).not.toContain("gmail.modify");
    expect(url.searchParams.get("scope")).not.toContain("gmail.compose");
  });

  it("zapisuje konto z zaszyfrowanym refresh tokenem i domyślnymi kalendarzami", async () => {
    const { session, state } = await begin();
    const r = await finish(session, state);
    expect(r).toMatchObject({ kind: "ok", missing: [], reconnected: false });
    const acc = (await stores.accounts.get(accountIdFor("sub-123")))!;
    expect(acc.email).toBe("biuro@certisec.net");
    expect(acc.label).toBe("Firma");
    expect(JSON.stringify(acc)).not.toContain("1//refresh-secret");
    expect(await decryptToken(kms, acc.token, acc.id)).toBe("1//refresh-secret");
    expect(acc.calendars).toEqual([
      { id: "primary@x", name: "Główny", primary: true, selected: true },
      { id: "swieta", name: "Święta", primary: false, selected: false },
    ]);
    // dane OAuth usunięte z sesji: kodu nie da się użyć drugi raz
    expect((await stores.sessions.get(s.hash))!.oauth).toBeNull();
  });

  it("zły state jest odrzucany i nic nie zapisuje", async () => {
    const { session } = await begin();
    expect(await finish(session, "inny")).toEqual({ kind: "invalid", reason: "state" });
    expect(await stores.accounts.list()).toEqual([]);
  });

  it("zły nonce jest odrzucany", async () => {
    const { session, state } = await begin();
    google.nonce = "podrobiony";
    expect(await finish(session, state)).toEqual({ kind: "invalid", reason: "nonce" });
  });

  it("brak refresh tokenu jest odrzucany", async () => {
    google = fakeGoogle({ refreshToken: null });
    const { session, state } = await begin();
    expect(await finish(session, state)).toEqual({ kind: "invalid", reason: "no-refresh-token" });
  });

  it("niezweryfikowany e-mail jest odrzucany", async () => {
    google = fakeGoogle({ claims: { email_verified: false } });
    const { session, state } = await begin();
    expect(await finish(session, state)).toEqual({ kind: "invalid", reason: "identity" });
  });

  it("przeterminowany powrót (ponad 10 minut) jest odrzucany", async () => {
    const { session, state } = await begin();
    expect(await finish(session, state, "kod", new Date(Date.now() + 11 * 60_000))).toEqual({ kind: "invalid", reason: "expired" });
  });

  it("wymaga pełnej sesji", async () => {
    const { session, state } = await begin();
    expect(await finish({ ...session, stage: "google" }, state)).toEqual({ kind: "invalid", reason: "stage" });
  });

  it("zgłasza brakujące uprawnienia, gdy użytkownik odznaczy część", async () => {
    google = fakeGoogle({ scope: "openid https://www.googleapis.com/auth/gmail.readonly" });
    const { session, state } = await begin();
    const r = await finish(session, state);
    // Wymagane są tylko kalendarz (2 zakresy) i odczyt poczty; reszta jest dokładana przy użyciu (etap 1).
    expect(r.kind === "ok" && r.missing.length).toBe(2);
  });

  it("ponowne podłączenie zachowuje ustawienia i przywraca status", async () => {
    let b = await begin();
    await finish(b.session, b.state);
    const id = accountIdFor("sub-123");
    await stores.accounts.update(id, { label: "Certisec", metadataOnly: true, status: "needs_reconnect" });
    google = fakeGoogle({ refreshToken: "1//nowy" });
    b = await begin();
    const r = await finish(b.session, b.state);
    expect(r).toMatchObject({ kind: "ok", reconnected: true });
    const acc = (await stores.accounts.get(id))!;
    expect(acc).toMatchObject({ label: "Certisec", metadataOnly: true, status: "ok" });
    expect(await decryptToken(kms, acc.token, id)).toBe("1//nowy");
    expect(await stores.accounts.list()).toHaveLength(1);
  });
});
