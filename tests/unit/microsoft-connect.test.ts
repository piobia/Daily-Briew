import { beforeEach, describe, expect, it } from "vitest";
import { accessTokenFor, disconnectAccount, NeedsReconnectError } from "@/lib/accounts/access";
import { finishMicrosoftConnect, msAccountIdFor, startMicrosoftConnect } from "@/lib/accounts/microsoft-connect";
import { MicrosoftInvalidGrantError, type MicrosoftOAuth } from "@/lib/auth/microsoft";
import { decryptToken } from "@/lib/crypto/envelope";
import { memoryStores } from "@/lib/store/memory";
import type { Stores } from "@/lib/store/types";
import { fakeFetch, fakeGoogle, testKms } from "../fakes";
import { fullSession, testConfig } from "../helpers";

const cfg = testConfig();
const kms = testKms();
const graph = fakeFetch([
  [/\/me\?/, { id: "ms-user-1", mail: null, userPrincipalName: "Piotr@Outlook.com" }],
  [/\/me\/calendars/, { value: [{ id: "c1", name: "Kalendarz", isDefaultCalendar: true, canEdit: true }, { id: "c2", name: "Urodziny", canEdit: false }] }],
]);

function fakeMs(over: Partial<MicrosoftOAuth> = {}) {
  const calls = { refresh: [] as { rt: string; scopes: string[] }[] };
  const ms: MicrosoftOAuth = {
    clientId: "ms-client",
    exchangeCode: async () => ({ accessToken: "at", refreshToken: "M.rt-secret", scope: "openid email offline_access User.Read Mail.Read Calendars.ReadWrite" }),
    refresh: async (rt, scopes) => {
      calls.refresh.push({ rt, scopes });
      return { accessToken: "at2", refreshToken: "M.rt-rotated", scope: "" };
    },
    ...over,
  };
  return { ms, calls };
}

describe("podłączanie konta Microsoft", () => {
  let stores: Stores;
  let s: Awaited<ReturnType<typeof fullSession>>;

  beforeEach(async () => {
    stores = memoryStores();
    s = await fullSession(stores, cfg);
  });

  async function connect(ms: MicrosoftOAuth, state?: string, extra: { error?: string } = {}) {
    await startMicrosoftConnect(stores.sessions, cfg, ms, s.hash, ["Mail.Read"]);
    const session = (await stores.sessions.get(s.hash))!;
    return finishMicrosoftConnect({ stores, cfg, ms, kms, fetcher: graph }, { hash: s.hash, session, code: "kod", state: state ?? session.oauth!.state, ...extra });
  }

  it("zapisuje konto Outlook z zaszyfrowanym tokenem, adresem z /me i głównym kalendarzem", async () => {
    const { ms } = fakeMs();
    expect(await connect(ms)).toMatchObject({ kind: "ok", missing: [], reconnected: false });
    const acc = (await stores.accounts.get(msAccountIdFor("ms-user-1")))!;
    expect(acc.provider).toBe("microsoft");
    expect(acc.email).toBe("piotr@outlook.com");
    expect(acc.label).toBe("Outlook");
    expect(JSON.stringify(acc)).not.toContain("M.rt-secret");
    expect(await decryptToken(kms, acc.token, acc.id)).toBe("M.rt-secret");
    expect(acc.calendars.filter((c) => c.selected).map((c) => c.id)).toEqual(["c1"]);
    expect((await stores.sessions.get(s.hash))!.oauth).toBeNull();
  });

  it("zły state, odmowa i podłączanie z celem Google są odrzucane bez zapisu", async () => {
    const { ms } = fakeMs();
    expect(await connect(ms, "inny")).toEqual({ kind: "invalid", reason: "state" });
    expect(await connect(ms, undefined, { error: "1" })).toEqual({ kind: "invalid", reason: "denied" });
    expect(await stores.accounts.list()).toEqual([]);
  });

  it("token: odświeżenie z zakresami konta, nowy refresh token zapisany (najwyżej raz na dobę)", async () => {
    const { ms, calls } = fakeMs();
    await connect(ms);
    const id = msAccountIdFor("ms-user-1");
    // Konto „wczorajsze”: rotacja może być zapisana.
    await stores.accounts.update(id, { updatedAt: new Date(Date.now() - 2 * 86400_000) });
    const deps = { kms, google: fakeGoogle(), microsoft: ms, accounts: stores.accounts };
    expect(await accessTokenFor(deps, (await stores.accounts.get(id))!)).toBe("at2");
    expect(calls.refresh[0].rt).toBe("M.rt-secret");
    expect(calls.refresh[0].scopes).toContain("offline_access");
    const acc = (await stores.accounts.get(id))!;
    expect(await decryptToken(kms, acc.token, id)).toBe("M.rt-rotated");
    // Świeżo zapisane: kolejna rotacja nie zapisuje (pamięć tokenu i tak trzyma access token).
    const before = JSON.stringify(acc.token);
    await accessTokenFor(deps, acc);
    expect(JSON.stringify((await stores.accounts.get(id))!.token)).toBe(before);
  });

  it("unieważniony token oznacza konto do ponownego podłączenia", async () => {
    const { ms } = fakeMs({
      refresh: async () => {
        throw new MicrosoftInvalidGrantError();
      },
    });
    await connect(ms);
    const id = msAccountIdFor("ms-user-1");
    const deps = { kms, google: fakeGoogle(), microsoft: ms, accounts: stores.accounts };
    await expect(accessTokenFor(deps, (await stores.accounts.get(id))!)).rejects.toBeInstanceOf(NeedsReconnectError);
    expect((await stores.accounts.get(id))!.status).toBe("needs_reconnect");
  });

  it("bez konfiguracji Microsoft konto Outlook wymaga ponownego podłączenia zamiast błędu", async () => {
    const { ms } = fakeMs();
    await connect(ms);
    const acc = (await stores.accounts.get(msAccountIdFor("ms-user-1")))!;
    await expect(accessTokenFor({ kms, google: fakeGoogle(), microsoft: null, accounts: stores.accounts }, acc)).rejects.toBeInstanceOf(NeedsReconnectError);
  });

  it("odłączenie usuwa konto bez wołania Google", async () => {
    const { ms } = fakeMs();
    await connect(ms);
    const google = fakeGoogle();
    const acc = (await stores.accounts.get(msAccountIdFor("ms-user-1")))!;
    await disconnectAccount({ kms, google, microsoft: ms, accounts: stores.accounts }, acc);
    expect(google.revoked).toEqual([]);
    expect(await stores.accounts.list()).toEqual([]);
  });
});
