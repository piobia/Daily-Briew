import type { AccountRecord } from "../store/types";
import { missingScopes, OPTIONAL_FEATURES, optionalMissing, OPTIONAL_SCOPES, type OptionalFeature } from "./connect";
import { msHasFeature, msMissingScopes } from "./microsoft-connect";

/**
 * Etap 4: uprawnienia konta niezależnie od dostawcy. Google i Microsoft nazywają je inaczej,
 * reszta aplikacji pyta tylko „czy to konto może tworzyć wersje robocze / przenosić do kosza / wysyłać”.
 */
export function hasFeature(account: Pick<AccountRecord, "provider" | "grantedScopes">, f: OptionalFeature): boolean {
  return account.provider === "microsoft" ? msHasFeature(account.grantedScopes, f) : account.grantedScopes.includes(OPTIONAL_SCOPES[f]);
}

/** Brakujące uprawnienia podstawowe (nazwy dostawcy). */
export function accountMissing(account: Pick<AccountRecord, "provider" | "grantedScopes">): string[] {
  return account.provider === "microsoft" ? msMissingScopes(account.grantedScopes) : missingScopes(account.grantedScopes);
}

/** Dodatkowe uprawnienia, których konto jeszcze nie ma (Włącz przy pierwszym użyciu). */
export function accountOptionalMissing(account: Pick<AccountRecord, "provider" | "grantedScopes">): OptionalFeature[] {
  return account.provider === "microsoft" ? OPTIONAL_FEATURES.filter((f) => !msHasFeature(account.grantedScopes, f)) : optionalMissing(account.grantedScopes);
}
