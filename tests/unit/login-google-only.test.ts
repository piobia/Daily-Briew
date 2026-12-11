import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, withDefaults } from "@/lib/store/types";
import { apiRequest, fullSession, useTestEnv } from "../helpers";

const settingsRoute = await import("@/app/api/settings/route");

describe("logowanie samym Google: przełącznik passkeya", () => {
  it("domyślnie wyłączony, także dla starych ustawień bez pola", () => {
    expect(DEFAULT_SETTINGS.requirePasskey).toBe(false);
    const old: Partial<typeof DEFAULT_SETTINGS> = { ...DEFAULT_SETTINGS };
    delete old.requirePasskey;
    expect(withDefaults(old).requirePasskey).toBe(false);
  });

  it("włączenie wymaga passkeya na tej domenie; wyłączenie zawsze działa", async () => {
    const { cfg, stores } = useTestEnv();
    const s = await fullSession(stores, cfg);
    const patch = (requirePasskey: boolean) => settingsRoute.PATCH(apiRequest("/api/settings", s, "PATCH", { requirePasskey }));
    expect((await patch(true)).status).toBe(409);
    expect((await stores.settings.get()).requirePasskey).toBe(false);
    const rpId = new URL(cfg.appOrigin).hostname;
    await stores.passkeys.add({ id: "c1", publicKey: "AA", counter: 0, transports: [], deviceLabel: "Android", createdAt: new Date(), rpId });
    expect((await patch(true)).status).toBe(200);
    expect((await stores.settings.get()).requirePasskey).toBe(true);
    expect((await patch(false)).status).toBe(200);
    expect((await stores.settings.get()).requirePasskey).toBe(false);
  });
});
