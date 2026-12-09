import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getConfig } from "./config";
import { loadSession, SESSION_COOKIE } from "./session";
import { getStores } from "./store";

export async function getPageSession() {
  const jar = await cookies();
  return loadSession(getStores().sessions, getConfig(), jar.get(SESSION_COOKIE)?.value);
}

/** Strona tylko dla pełnej sesji (Google + passkey). */
export async function requireFullSession() {
  const s = await getPageSession();
  if (!s) redirect("/login");
  if (s.record.stage === "google") redirect("/passkey");
  if (s.record.stage !== "full") redirect("/login");
  return s;
}
