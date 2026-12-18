import type { AccountRecord } from "../store/types";
import { accountMissing, accountOptionalMissing } from "./features";

/** Konto bez tokenu: tylko to, co potrzebne w interfejsie. */
export function accountView(a: AccountRecord) {
  return {
    id: a.id,
    provider: a.provider ?? "google",
    email: a.email,
    label: a.label,
    color: a.color,
    calendars: a.calendars,
    gmailLabels: a.gmailLabels,
    metadataOnly: a.metadataOnly,
    status: a.status,
    missingScopes: accountMissing(a),
    optionalMissing: accountOptionalMissing(a),
  };
}
export type AccountView = ReturnType<typeof accountView>;
