import { describe, expect, it } from "vitest";
import { USER_COLLECTIONS } from "@/lib/store/firestore";
// @ts-expect-error: moduł .mjs bez typów
import { OWNER_ID as SCRIPT_OWNER, USER_COLLECTIONS as SCRIPT_COLLECTIONS } from "../../scripts/migrate-users-core.mjs";
import { OWNER_ID } from "@/lib/users";

describe("skrypt migracji", () => {
  it("kopiuje dokładnie te kolekcje, których używa aplikacja, i tego samego właściciela", () => {
    expect([...SCRIPT_COLLECTIONS].sort()).toEqual([...USER_COLLECTIONS].sort());
    expect(SCRIPT_OWNER).toBe(OWNER_ID);
  });
});
