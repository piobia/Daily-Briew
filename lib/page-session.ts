import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getConfig } from "./config";
import { storesForSession } from "./guard";
import { loadSession, SESSION_COOKIE } from "./session";
import { getHub } from "./store";

export async function getPageSession() {
  const jar = await cookies();
  return loadSession(getHub().global.sessions, getConfig(), jar.get(SESSION_COOKIE)?.value);
}

/** Strona tylko dla pełnej sesji, przypisanej do użytkownika, który ma dostęp do danych. */
export async function requireFullSession() {
  const s = await getPageSession();
  if (!s) redirect("/login");
  if (s.record.stage === "google") redirect("/passkey");
  if (s.record.stage !== "full") redirect("/login");
  const scoped = await storesForSession(getHub(), getConfig(), s.hash, s.record);
  if (!scoped) redirect("/login?blad=brak-dostepu");
  return { ...s, uid: scoped.uid as string, stores: scoped.stores };
}
