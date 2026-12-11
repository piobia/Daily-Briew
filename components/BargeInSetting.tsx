"use client";
import { useSyncExternalStore } from "react";
import { BARGE_IN_KEY, bargeInEnabled, setBargeIn } from "@/lib/client/speech";
import { card } from "./Ui";

const EVENT = "brief:barge-in";
const subscribe = (cb: () => void) => {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", cb);
  };
};

/** Przerywanie lektora głosem w trybie rozmowy (ustawienie tego urządzenia). */
export function BargeInSetting() {
  const on = useSyncExternalStore(subscribe, bargeInEnabled, () => false);
  return (
    <section className={`${card} flex items-center justify-between gap-4`}>
      <span>
        <span className="block font-medium">Przerywanie głosem</span>
        <span className="block text-sm text-slate-600 dark:text-slate-400">
          W trybie rozmowy możesz wejść asystentowi w słowo, a on zamilknie i posłucha. Wyłącz, jeśli przerywa mu radio albo hałas. Dotyczy tego urządzenia.
        </span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label="Przerywanie głosem"
        data-key={BARGE_IN_KEY}
        onClick={() => {
          setBargeIn(!on);
          window.dispatchEvent(new Event(EVENT));
        }}
        className={`relative h-8 w-14 shrink-0 rounded-full transition ${on ? "bg-indigo-700" : "bg-slate-300 dark:bg-slate-700"}`}
      >
        <span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${on ? "left-7" : "left-1"}`} />
      </button>
    </section>
  );
}
