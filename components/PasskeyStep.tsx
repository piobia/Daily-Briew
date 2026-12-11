"use client";
import { alertBox, primaryBtn } from "@/components/AuthCard";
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

  // Krótki kod przyczyny, żeby dało się zdiagnozować błąd bez konsoli (bez treści i danych).
  function fail(step: string, status: number, data: unknown): never {
    const code = (data as { error?: string } | null)?.error;
    throw new Error(`${step} ${status}${code ? " " + code : ""}`);
  }

  async function run() {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      if (session.hasPasskey) {
        const opt = await post<Record<string, unknown>>("/api/auth/passkey/login-options", session.csrfToken);
        if (!opt.ok) fail("opcje", opt.status, opt.data);
        const response = await startAuthentication({ optionsJSON: opt.data as never });
        const v = await post("/api/auth/passkey/login-verify", session.csrfToken, { response });
        if (!v.ok) fail("weryfikacja", v.status, v.data);
      } else {
        const opt = await post<Record<string, unknown>>("/api/auth/passkey/register-options", session.csrfToken);
        if (!opt.ok) fail("opcje", opt.status, opt.data);
        const response = await startRegistration({ optionsJSON: opt.data as never });
        const v = await post("/api/auth/passkey/register-verify", session.csrfToken, { response, deviceLabel: deviceLabel() });
        if (!v.ok) fail("weryfikacja", v.status, v.data);
      }
      markPasskeyDevice();
      // Pełne przeładowanie, żeby serwer zobaczył nowe ciasteczko sesji.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      location.href = "/";
    } catch (err) {
      const e = err as { name?: string; message?: string };
      // Błąd przeglądarki (np. NotAllowedError = anulowane) albo kod z serwera.
      const why = e?.name && e.name !== "Error" ? e.name : (e?.message ?? "").slice(0, 60);
      setError(`Nie udało się. Spróbuj ponownie albo zaloguj się od nowa.${why ? ` (kod: ${why})` : ""}`);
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
      {error && <p className={alertBox}>{error}</p>}
      <button
        onClick={run}
        disabled={busy}
        className={primaryBtn}
      >
        {session.hasPasskey ? "Użyj passkeya" : "Utwórz passkey"}
      </button>
    </div>
  );
}
