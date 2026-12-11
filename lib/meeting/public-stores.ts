import type { AppConfig } from "../config";
import { NoUserSpaceError } from "../store/hub";
import type { DataHub, Stores } from "../store/types";
import { ensureOwner } from "../users";
import { tokenHash } from "./request";

/**
 * Publiczna strona spotkania (bez logowania): użytkownika wskazuje wyłącznie indeks skrótu tokenu.
 * Prośby sprzed indeksu należą do właściciela aplikacji. Zwraca null, gdy nie ma czyich danych sprawdzić.
 */
export async function storesForMeetingToken(hub: DataHub, cfg: Pick<AppConfig, "allowedEmails">, token: string): Promise<Stores | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const uid = (await hub.global.meetingIndex.get(tokenHash(token))) ?? (await ensureOwner(hub.global, cfg)).id;
  try {
    return await hub.forUser(uid);
  } catch (e) {
    if (e instanceof NoUserSpaceError) return null;
    throw e;
  }
}
