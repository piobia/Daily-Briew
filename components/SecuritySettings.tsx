"use client";
import { startRegistration } from "@simplewebauthn/browser";
import { useEffect, useState } from "react";
import { deviceLabel, getJson, getSession, post, send, type SessionInfo } from "@/lib/client/api";
import { markPasskeyDevice } from "@/components/PasskeyUnlock";
import { btnSecondary, card } from "@/components/Ui";

/** Passkeye: liczba zapisanych i dodanie passkeya na tym urządzeniu. */
export function SecuritySettings() {
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  /** Wymóg passkeya po Google (null: jeszcze nie wiadomo). */
  const [requirePasskey, setRequirePasskey] = useState<boolean | null>(null);

  useEffect(() => {
    getSession().then(setSession);
    getJson<{ settings: { requirePasskey: boolean } }>("/api/settings").then((r) => {
      if (r.ok) setRequirePasskey(r.data.settings.requirePasskey);
    });
  }, []);

  async function toggleRequire(value: boolean) {
    if (!session) return;
    setMsg(null);
    if (value && session.passkeyCount === 0) return setMsg("Najpierw dodaj passkey na tym urządzeniu.");
    const r = await send<{ settings: { requirePasskey: boolean } }>("PATCH", "/api/settings", session.csrfToken, { requirePasskey: value });
    if (!r.ok) return setMsg("Nie udało się zapisać.");
    setRequirePasskey(r.data.settings.requirePasskey);
  }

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

  return (
    <section className={card}>
      <h2 className="font-medium">Passkeye</h2>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
        Zapisane: {session ? session.passkeyCount : "…"}. Logujesz się kontem Google. Passkey to druga droga: na urządzeniu z passkeyem wystarczy odcisk palca lub
        PIN, bez Google.
      </p>
      <label className="mt-3 flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          className="mt-1 h-4 w-4"
          checked={requirePasskey ?? false}
          disabled={requirePasskey === null}
          onChange={(e) => void toggleRequire(e.target.checked)}
        />
        <span>
          Wymagaj passkeya po logowaniu Google
          <span className="block text-slate-500">Bezpieczniej: samo konto Google nie wystarczy. Na nowym urządzeniu trzeba będzie dodać passkey.</span>
        </span>
      </label>
      {session?.email && <p className="mt-2 text-sm text-slate-500">Zalogowano jako {session.email}</p>}
      {msg && <p className="mt-2 text-sm">{msg}</p>}
      <button onClick={addPasskey} className={`mt-4 ${btnSecondary}`}>
        Dodaj passkey na tym urządzeniu
      </button>
    </section>
  );
}

/** Wylogowanie (zostaje na ekranie głównym). */
export function LogoutButton() {
  async function logout() {
    const s = await getSession();
    if (s) await post("/api/auth/logout", s.csrfToken);
    // Pełne przeładowanie: nowe ciasteczko sesji musi trafić do serwera.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    location.href = "/login";
  }
  return (
    <button onClick={logout} className="inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm text-slate-500 transition hover:bg-slate-200/60 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-slate-100">
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
      </svg>
      Wyloguj
    </button>
  );
}
