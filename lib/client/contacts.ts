import { getJson } from "./api";

import type { Contact } from "../contacts-match";

export { matchContacts, type Contact } from "../contacts-match";

let loading: Promise<Contact[]> | null = null;

/** Jedno pobranie na wczytanie strony; błąd = brak podpowiedzi. */
export function loadContacts(): Promise<Contact[]> {
  loading ??= getJson<{ items: Contact[] }>("/api/contacts").then((r) => (r.ok ? r.data.items : []), () => []);
  return loading;
}
