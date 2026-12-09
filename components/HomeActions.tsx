"use client";
import { startRegistration } from "@simplewebauthn/browser";
import { useEffect, useState } from "react";
import { deviceLabel, getSession, post, type SessionInfo } from "@/lib/client/api";
import { markPasskeyDevice } from "@/components/PasskeyUnlock";

export function HomeActions() {
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    getSession().then(setSession);
  }, []);

  async function addPasskey() {
    if (!session) return;
    setMsg(null);
    try {
      const opt = await post<Record<string, unknown>>("/api/auth/passkey/register-options", session.csrfToken);
      if (!opt.ok) throw new Error();
      const response = await startRegistration({ optionsJSON: opt.data as never });
      const v = await post("/api/auth/passkey/register-verify", session.csrfToken, { response, deviceLabel: deviceLabel() });
      if (!v.ok) throw new Error();
      markPasskeyDevice();
      setMsg("Dodano passkey na tym urządzeniu.");
      setSession(await getSession());
    } catch {
      setMsg("Nie udało się dodać passkeya (może już istnieje na tym urządzeniu).");
    }
  }

  async function logout() {
    if (!session) return;
    await post("/api/auth/logout", session.csrfToken);
    // Pełne przeładowanie: nowe ciasteczko sesji musi trafić do serwera.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    location.href = "/login";
  }

  return (
    <section className="rounded-2xl border border-slate-200 p-5 dark:border-slate-800">
      <h2 className="font-medium">Bezpieczeństwo</h2>
      <p className="mt-1 text-slate-600 dark:text-slate-400">
        Passkeye: {session ? session.passkeyCount : "…"}. Dodaj passkey na każdym urządzeniu, z którego się logujesz, chyba że synchronizuje je Menedżer haseł Google.
      </p>
      {msg && <p className="mt-2 text-sm">{msg}</p>}
      <div className="mt-4 flex gap-3">
        <button onClick={addPasskey} className="rounded-xl border border-slate-300 px-4 py-2 dark:border-slate-700">Dodaj passkey</button>
        <button onClick={logout} className="rounded-xl border border-slate-300 px-4 py-2 dark:border-slate-700">Wyloguj</button>
      </div>
    </section>
  );
}
