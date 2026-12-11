import { Firestore } from "@google-cloud/firestore";
import { describe, expect, it } from "vitest";
import { firestoreHub } from "@/lib/store/firestore";
import { NoUserSpaceError } from "@/lib/store/hub";
// @ts-expect-error: moduł .mjs bez typów
import { backfill, copyFromUser, copyToUser, ensureOwnerDoc, setLayout, verifyCopy } from "../../scripts/migrate-users-core.mjs";

/** Uruchamiane przez `npm run test:emulator` (emulator Firestore). */
const enabled = !!process.env.FIRESTORE_EMULATOR_HOST;

describe.skipIf(!enabled)("migracja do users/{uid} i wycofanie", () => {
  const db = new Firestore({ projectId: "demo-brief", databaseId: "migracja", ignoreUndefinedProperties: true });
  const now = new Date("2026-12-11T08:00:00Z");
  const later = new Date(now.getTime() + 86_400_000);

  it("kopiuje dane, przypisuje passkeye i sesje, przełącza układ, wycofanie wraca do starych kolekcji", async () => {
    // Stan sprzed migracji: dane w kolekcjach najwyższego poziomu.
    await db.collection("notes").doc("n1").set({ id: "n1", text: "Kupić mleko", done: false, createdAt: now, updatedAt: now });
    await db.collection("config").doc("settings").set({ requirePasskey: false });
    await db.collection("meetings").doc("m1").set({ id: "m1", status: "sent", expireAt: later });
    await db.collection("passkeys").doc("p1").set({ id: "p1", publicKey: "AA", counter: 0, transports: [], deviceLabel: "Laptop", createdAt: now });
    await db.collection("sessions").doc("s1").set({ stage: "full", email: "owner@gmail.com", csrfToken: "t", createdAt: now, lastSeenAt: now, expireAt: later });

    await ensureOwnerDoc(db, ["owner@gmail.com", "Biuro@Firma.net"]);
    await copyToUser(db);
    expect(await verifyCopy(db)).toEqual([]);
    expect(await backfill(db)).toEqual({ passkeys: 1, sessions: 1, meetings: 1 });

    // Aplikacja przed przełączeniem (legacy) i po nim (users) widzi te same dane właściciela.
    const legacy = firestoreHub(db, { defaultLayout: "legacy", layoutCacheMs: 0 });
    expect((await (await legacy.forUser("owner")).notes.list()).map((n) => n.id)).toEqual(["n1"]);
    await setLayout(db, "users");
    const hub = firestoreHub(db, { defaultLayout: "legacy", layoutCacheMs: 0 });
    const owner = await hub.forUser("owner");
    expect((await owner.notes.get("n1"))?.createdAt).toBeInstanceOf(Date);
    expect((await owner.passkeys.list()).map((p) => p.id)).toEqual(["p1"]);
    expect(await hub.global.meetingIndex.get("m1")).toBe("owner");
    expect((await hub.global.users.findByEmail("biuro@firma.net"))?.id).toBe("owner");
    expect((await hub.global.sessions.get("s1"))?.uid).toBe("owner");

    // Inny użytkownik nie widzi danych właściciela.
    await db.collection("users").doc("anna").set({ emails: ["anna@example.com"], role: "user", features: { pers: false }, createdAt: now });
    const anna = await hub.forUser("anna");
    expect(await anna.notes.list()).toEqual([]);
    expect(await anna.notes.get("n1")).toBeNull();
    expect(await anna.passkeys.list()).toEqual([]);

    // Zmiana po migracji, potem wycofanie: zmiana wraca do starych kolekcji.
    await owner.notes.update("n1", { done: true });
    await copyFromUser(db);
    await setLayout(db, "legacy");
    const back = firestoreHub(db, { defaultLayout: "users", layoutCacheMs: 0 });
    expect((await (await back.forUser("owner")).notes.get("n1"))?.done).toBe(true);
    await expect(back.forUser("anna")).rejects.toBeInstanceOf(NoUserSpaceError);
  });
});
