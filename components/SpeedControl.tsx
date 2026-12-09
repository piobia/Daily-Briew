"use client";
import { useSyncExternalStore } from "react";
import { RATE_EVENT, RATES, setSpeechRate, speechRate } from "@/lib/client/speech";

function subscribe(cb: () => void) {
  window.addEventListener(RATE_EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(RATE_EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

/** Szybkość mowy asystenta w nagłówku: dotknięcie przełącza 1× → 1,25× → … → 2×. */
export function SpeedControl() {
  const rate = useSyncExternalStore(subscribe, speechRate, () => 1);
  const label = `${String(rate).replace(".", ",")}×`;
  return (
    <button
      type="button"
      onClick={() => setSpeechRate(RATES[(RATES.indexOf(rate) + 1) % RATES.length])}
      className="h-9 min-w-12 rounded-full border border-slate-300 px-2 text-sm font-medium tabular-nums text-slate-700 dark:border-slate-700 dark:text-slate-300"
      aria-label={`Szybkość mowy asystenta: ${label}. Dotknij, żeby zmienić.`}
      title="Szybkość mowy asystenta"
    >
      {label}
    </button>
  );
}
