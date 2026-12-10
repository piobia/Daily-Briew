import { describe, expect, it } from "vitest";
import { accessTokenFor, disconnectAccount, NeedsReconnectError } from "@/lib/accounts/access";
import { splitForSpeech } from "@/lib/client/speech";
import { SYSTEM_PROMPT, systemBlocks } from "@/lib/commands/run";
import { encryptToken } from "@/lib/crypto/envelope";
import type { AccountRecord, AccountStore } from "@/lib/store/types";
import { fakeGoogle, testKms } from "../fakes";

const kms = testKms();

async function account(id = "acc1"): Promise<AccountRecord> {
  const now = new Date();
  return {
    id, email: `${id}@example.pl`, googleSub: `sub-${id}`, label: id, color: "#4f46e5",
    token: await encryptToken(kms, "1//refresh", id), grantedScopes: [],
    calendars: [], gmailLabels: [], metadataOnly: false, status: "ok", lastBriefAt: null, createdAt: now, updatedAt: now,
  };
}

function counting() {
  const g = fakeGoogle();
  let calls = 0;
  const refresh = g.refreshAccessToken;
  g.refreshAccessToken = async (rt: string) => {
    calls++;
    return refresh(rt);
  };
  const updates: string[] = [];
  const accounts = { update: async (id: string) => void updates.push(id), delete: async () => {} } as unknown as AccountStore;
  return { g, accounts, updates, calls: () => calls };
}

describe("token Google w pamięci", () => {
  it("drugie wywołanie nie odświeża tokenu", async () => {
    const { g, accounts, calls } = counting();
    const acc = await account();
    expect(await accessTokenFor({ kms, google: g, accounts }, acc)).toBe("access-token");
    expect(await accessTokenFor({ kms, google: g, accounts }, acc)).toBe("access-token");
    expect(calls()).toBe(1);
  });

  it("nowe podłączenie konta (inny zaszyfrowany token) pobiera nowy token", async () => {
    const { g, accounts, calls } = counting();
    await accessTokenFor({ kms, google: g, accounts }, await account());
    await accessTokenFor({ kms, google: g, accounts }, await account());
    expect(calls()).toBe(2);
  });

  it("odłączenie konta zapomina token", async () => {
    const { g, accounts, calls } = counting();
    const acc = await account();
    await accessTokenFor({ kms, google: g, accounts }, acc);
    await disconnectAccount({ kms, google: g, accounts }, acc);
    await accessTokenFor({ kms, google: g, accounts }, acc);
    expect(calls()).toBe(2);
  });

  it("unieważniony token nie trafia do pamięci", async () => {
    const { g, accounts, updates } = counting();
    g.invalidGrant = true;
    const acc = await account();
    await expect(accessTokenFor({ kms, google: g, accounts }, acc)).rejects.toBeInstanceOf(NeedsReconnectError);
    expect(updates).toEqual(["acc1"]);
    await expect(accessTokenFor({ kms, google: g, accounts }, { ...acc, status: "needs_reconnect" })).rejects.toBeInstanceOf(NeedsReconnectError);
  });
});

describe("pamięć podręczna instrukcji asystenta", () => {
  it("stała część ma znacznik cache, kontekst idzie osobno", () => {
    const blocks = systemBlocks(`${SYSTEM_PROMPT}\n\nDziś: środa`);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({ text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } });
    expect(blocks[1]).toEqual({ type: "text", text: "Dziś: środa" });
  });

  it("inny tekst zostaje jednym blokiem", () => {
    expect(systemBlocks("inne")).toEqual([{ type: "text", text: "inne" }]);
  });
});

describe("lektor zaczyna od pierwszego zdania", () => {
  it("krótka odpowiedź zostaje w całości", () => {
    expect(splitForSpeech("Masz jutro dwa spotkania.")).toEqual(["Masz jutro dwa spotkania."]);
  });

  it("dłuższa odpowiedź: pierwsze zdanie osobno", () => {
    const t = "Jutro masz trzy spotkania. Pierwsze o dziewiątej z Anną, drugie o jedenastej w biurze, a trzecie po południu online.";
    expect(splitForSpeech(t)).toEqual(["Jutro masz trzy spotkania.", "Pierwsze o dziewiątej z Anną, drugie o jedenastej w biurze, a trzecie po południu online."]);
  });

  it("bez końca zdania w zasięgu: jedna część", () => {
    const t = "a".repeat(300);
    expect(splitForSpeech(t)).toEqual([t]);
  });
});
