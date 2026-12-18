import type { AudioStorage } from "./audio/storage";
import type { UserKeyring } from "./crypto/user-keys";
import type { Deps as DataDeps } from "./data/preview";
import { requestId } from "./registration";
import type { GlobalStores, Stores, UserRecord } from "./store/types";
import { OWNER_ID } from "./users";
import { wipeAll } from "./wipe";

/**
 * „Moje dane”: eksport wszystkiego, co aplikacja trzyma o użytkowniku, i usunięcie konta.
 * Eksport nigdy nie zawiera tokenów, kluczy ani skrótów linków.
 */
export async function exportUserData(stores: Stores, user: UserRecord | null, now = new Date()) {
  const briefs = [];
  let before: Date | undefined;
  for (let page = 0; page < 50; page++) {
    const batch = await stores.briefs.list({ limit: 200, before, now });
    briefs.push(...batch);
    if (batch.length < 200) break;
    before = batch[batch.length - 1].createdAt;
  }
  const [settings, accounts, slots, notes, meetings, invites, mailEvents] = await Promise.all([
    stores.settings.get(),
    stores.accounts.list(),
    stores.slots.list(),
    stores.notes.list(),
    stores.meetings.list(),
    stores.invites.list(),
    stores.mailEvents.list(),
  ]);
  return {
    exportedAt: now.toISOString(),
    app: "Daily Brief",
    profile: user
      ? {
          emails: user.emails,
          createdAt: user.createdAt,
          firstName: user.profile?.firstName ?? null,
          lastName: user.profile?.lastName ?? null,
          phone: user.profile?.phone ?? null,
          company: user.profile?.company ?? null,
          consents: user.consents ?? null,
          verifiedAt: user.verifiedAt ?? null,
        }
      : null,
    settings,
    // Bez tokenów: tylko opis podłączonych kont.
    accounts: accounts.map((a) => ({
      email: a.email,
      provider: a.provider ?? "google",
      label: a.label,
      status: a.status,
      grantedScopes: a.grantedScopes,
      calendars: a.calendars,
      gmailLabels: a.gmailLabels,
      metadataOnly: a.metadataOnly,
      createdAt: a.createdAt,
    })),
    slots,
    briefs,
    notes,
    meetings,
    invites,
    mailEvents,
  };
}

/**
 * Usunięcie konta (nie dla właściciela): odłączenie skrzynek z cofnięciem dostępu, nagrania, cała przestrzeń
 * users/{uid}, passkeye, profil, a na końcu klucz szyfrujący (tokeny, gdyby gdzieś zostały, są nie do odczytania).
 */
export async function deleteAccount(deps: {
  global: Pick<GlobalStores, "users" | "passkeys" | "registrations">;
  uid: string;
  stores: Stores;
  data: DataDeps;
  audio: AudioStorage | null;
  keyring: UserKeyring | null;
}): Promise<void> {
  if (deps.uid === OWNER_ID) throw new Error("owner-cannot-delete");
  const user = await deps.global.users.get(deps.uid);
  await wipeAll({ stores: deps.stores, data: deps.data, audio: deps.audio });
  await deps.global.passkeys.deleteFor(deps.uid);
  await deps.global.users.deleteAll(deps.uid);
  for (const e of user?.emails ?? []) await deps.global.registrations.delete(requestId(e));
  if (deps.keyring) await deps.keyring.destroy(deps.uid);
}
