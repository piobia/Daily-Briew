"use client";
import { startAuthentication } from "@simplewebauthn/browser";
import { useEffect, useState } from "react";

/** Znacznik w tym urządzeniu: „tu jest passkey Brief” (sam znacznik, bez żadnych danych). */
export const PASSKEY_FLAG = "brief.passkey";

export function markPasskeyDevice() {
  try {
    localStorage.setItem(PASSKEY_FLAG, "1");
  } catch {
    // tryb prywatny: trudno, przycisk będzie ukryty pod linkiem
  }
}

/** Logowanie samym odciskiem palca / PIN-em na urządzeniu, które ma już passkey. */
export function PasskeyUnlock() {
  const [known, setKnown] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let flag = false;
    try {
      flag = localStorage.getItem(PASSKEY_FLAG) === "1";
    } catch {
      flag = false;
    }
    // Odczyt localStorage możliwy dopiero w przeglądarce, stąd stan ustawiany po montażu.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setKnown(flag);
  }, []);

  async function unlock() {
    setBusy(true);
    setError(null);
    try {
      const opt = await fetch("/api/auth/passkey/unlock-options", { method: "POST" });
      if (opt.status === 409) throw new Error("none");
      if (!opt.ok) throw new Error();
      const response = await startAuthentication({ optionsJSON: await opt.json() });
      const v = await fetch("/api/auth/passkey/unlock-verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ response }),
      });
      if (!v.ok) throw new Error();
      markPasskeyDevice();
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      location.href = "/";
    } catch (e) {
      setError(
        (e as Error).message === "none"
          ? "Nie ma jeszcze żadnego passkeya. Zaloguj się przez Google."
          : "Nie udało się. Jeśli to nowe urządzenie, zaloguj się przez Google.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (known === null) return null;
  return known ? (
    <div className="space-y-3">
      <button onClick={unlock} disabled={busy} className="rounded-xl bg-indigo-700 px-5 py-3 font-medium text-white hover:bg-indigo-800 disabled:opacity-50">
        {busy ? "Sprawdzam…" : "Odblokuj odciskiem palca lub PIN-em"}
      </button>
      {error && <p className="rounded-lg bg-amber-100 p-3 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">{error}</p>}
    </div>
  ) : (
    <div className="space-y-2 text-sm">
      <button onClick={unlock} disabled={busy} className="text-slate-600 underline disabled:opacity-50 dark:text-slate-400">
        To urządzenie ma już passkey Brief? Odblokuj odciskiem lub PIN-em
      </button>
      {error && <p className="rounded-lg bg-amber-100 p-3 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">{error}</p>}
    </div>
  );
}
