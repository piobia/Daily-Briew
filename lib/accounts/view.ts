import type { AccountRecord } from "../store/types";
import { missingScopes, optionalMissing } from "./connect";

/** Konto bez tokenu: tylko to, co potrzebne w interfejsie. */
export function accountView(a: AccountRecord) {
  return {
    id: a.id,
    email: a.email,
    label: a.label,
    color: a.color,
    calendars: a.calendars,
    gmailLabels: a.gmailLabels,
    metadataOnly: a.metadataOnly,
    status: a.status,
    missingScopes: missingScopes(a.grantedScopes),
    optionalMissing: optionalMissing(a.grantedScopes),
  };
}
export type AccountView = ReturnType<typeof accountView>;
