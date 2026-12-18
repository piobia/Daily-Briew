import { accessTokenFor } from "../accounts/access";
import type { GoogleOAuth } from "../auth/google";
import type { MicrosoftOAuth } from "../auth/microsoft";
import type { Kms } from "../crypto/kms";
import type { Fetcher } from "../google/http";
import type { AccountRecord, AccountStore } from "../store/types";
import { googleCalendar, googleMail } from "./google";
import { microsoftCalendar, microsoftMail } from "./microsoft";
import type { OpenedAccount, ProviderId } from "./types";

export type { OpenedAccount } from "./types";

export type ProviderDeps = { kms: Kms; google: GoogleOAuth; microsoft?: MicrosoftOAuth | null; accounts: AccountStore; fetcher: Fetcher };

/** Dostawca konta. Konta sprzed etapu 3 nie mają tego pola: to zawsze Google (bez migracji danych). */
export function providerOf(account: Pick<AccountRecord, "provider">): ProviderId {
  return account.provider ?? "google";
}

/** Dane uwierzytelnienia otwartego konta, tylko dla lib/meeting/send-mail.ts (jedyne miejsce wysyłki). */
const credentials = new WeakMap<OpenedAccount, { fetcher: Fetcher; token: string }>();
export function credentialsOf(opened: OpenedAccount) {
  return credentials.get(opened) ?? null;
}

/**
 * Otwiera konto do pracy: pobiera token (NeedsReconnectError, gdy trzeba podłączyć ponownie)
 * i zwraca pocztę i kalendarz jego dostawcy. Zastępuje bezpośrednie wołanie API Google.
 */
export async function openAccount(deps: ProviderDeps, account: AccountRecord): Promise<OpenedAccount> {
  const provider = providerOf(account);
  switch (provider) {
    case "google": {
      const token = await accessTokenFor(deps, account);
      const opened: OpenedAccount = { provider, mail: googleMail(deps.fetcher, token), calendar: googleCalendar(deps.fetcher, token) };
      credentials.set(opened, { fetcher: deps.fetcher, token });
      return opened;
    }
    case "microsoft": {
      const token = await accessTokenFor(deps, account);
      const opened: OpenedAccount = { provider, mail: microsoftMail(deps.fetcher, token), calendar: microsoftCalendar(deps.fetcher, token, account.email) };
      credentials.set(opened, { fetcher: deps.fetcher, token });
      return opened;
    }
  }
}
