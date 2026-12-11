"use client";
import { startAuthentication } from "@simplewebauthn/browser";
import { useEffect, useState } from "react";
import { alertBox, FingerprintIcon, primaryBtn, secondaryBtn } from "@/components/AuthCard";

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
export function PasskeyUnlock({ secondary = false }: { secondary?: boolean }) {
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

  // Przed odczytem znacznika: miejsce na przycisk, żeby układ nie skakał.
  if (known === null) return <div className="h-[3.25rem]" aria-hidden />;
  return (
    <div className="space-y-3">
      {known ? (
        <button onClick={unlock} disabled={busy} className={secondary ? secondaryBtn : primaryBtn}>
          <FingerprintIcon />
          {busy ? "Sprawdzam…" : "Zaloguj odciskiem palca"}
        </button>
      ) : (
        <button onClick={unlock} disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-2xl px-5 py-3 text-sm font-medium text-indigo-700 transition hover:bg-indigo-50 disabled:opacity-50 dark:text-indigo-300 dark:hover:bg-indigo-950/50">
          <FingerprintIcon />
          {busy ? "Sprawdzam…" : "Masz tu passkey? Odblokuj"}
        </button>
      )}
      {error && <p className={alertBox}>{error}</p>}
    </div>
  );
}
