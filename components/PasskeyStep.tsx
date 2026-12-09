"use client";
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { useEffect, useState } from "react";
import { markPasskeyDevice } from "@/components/PasskeyUnlock";
import { deviceLabel, getSession, post, type SessionInfo } from "@/lib/client/api";

export function PasskeyStep() {
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getSession().then((s) => {
      if (s) setSession(s);
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      else location.href = "/login";
    });
  }, []);

  async function run() {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      if (session.hasPasskey) {
        const opt = await post<Record<string, unknown>>("/api/auth/passkey/login-options", session.csrfToken);
        if (!opt.ok) throw new Error();
        const response = await startAuthentication({ optionsJSON: opt.data as never });
        const v = await post("/api/auth/passkey/login-verify", session.csrfToken, { response });
        if (!v.ok) throw new Error();
      } else {
        const opt = await post<Record<string, unknown>>("/api/auth/passkey/register-options", session.csrfToken);
        if (!opt.ok) throw new Error();
        const response = await startRegistration({ optionsJSON: opt.data as never });
        const v = await post("/api/auth/passkey/register-verify", session.csrfToken, { response, deviceLabel: deviceLabel() });
        if (!v.ok) throw new Error();
      }
      markPasskeyDevice();
      // Pełne przeładowanie, żeby serwer zobaczył nowe ciasteczko sesji.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      location.href = "/";
    } catch {
      setError("Nie udało się. Spróbuj ponownie albo zaloguj się od nowa.");
      // Token CSRF się nie zmienia, ale wyzwanie trzeba pobrać od nowa: wystarczy ponowić.
    } finally {
      setBusy(false);
    }
  }

  if (!session) return <p>Ładowanie…</p>;
  return (
    <div className="space-y-4">
      <p className="text-slate-600 dark:text-slate-400">
        {session.hasPasskey
          ? `Zalogowano jako ${session.email}. Potwierdź logowanie passkeyem.`
          : `Zalogowano jako ${session.email}. To pierwsze logowanie: utwórz passkey na tym urządzeniu (odcisk palca, twarz albo PIN).`}
      </p>
      {error && <p className="rounded-lg bg-amber-100 p-3 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">{error}</p>}
      <button
        onClick={run}
        disabled={busy}
        className="rounded-xl bg-indigo-700 px-5 py-3 font-medium text-white hover:bg-indigo-800 disabled:opacity-50"
      >
        {session.hasPasskey ? "Użyj passkeya" : "Utwórz passkey"}
      </button>
    </div>
  );
}
