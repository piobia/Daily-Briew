"use client";
import { useEffect, useRef, useState } from "react";
import { alertBox, primaryBtn } from "./AuthCard";

declare global {
  interface Window {
    turnstile?: {
      render(el: HTMLElement, opts: Record<string, unknown>): string;
      reset(id?: string): void;
    };
  }
}

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const input =
  "mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-base dark:border-slate-700 dark:bg-slate-950";

type Result = "ok" | "closed" | "full";

/** Formularz wniosku o konto. Sprawdzenie Turnstile i tak powtarza serwer. */
export function RegisterForm({ siteKey }: { siteKey: string | null }) {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  // Pusty klucz = praca lokalna bez Turnstile (serwer wtedy nie sprawdza).
  const [token, setToken] = useState(siteKey === "" ? "local" : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Result | null>(null);
  const [f, setF] = useState({ firstName: "", lastName: "", email: "", phone: "", company: "", purpose: "", acceptPrivacy: false, acceptTerms: false });

  useEffect(() => {
    if (!siteKey || !box.current) return;
    const render = () => {
      if (!window.turnstile || !box.current || widget.current) return;
      widget.current = window.turnstile.render(box.current, {
        sitekey: siteKey,
        language: "pl",
        callback: (t: string) => setToken(t),
        "expired-callback": () => setToken(""),
        "error-callback": () => setToken(""),
      });
    };
    if (window.turnstile) return render();
    const s = document.createElement("script");
    s.src = SCRIPT;
    s.async = true;
    s.onload = render;
    document.head.appendChild(s);
  }, [siteKey]);

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setF({ ...f, [k]: e.target.type === "checkbox" ? (e.target as HTMLInputElement).checked : e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch("/api/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...f, phone: f.phone || null, company: f.company || null, purpose: f.purpose || null, turnstile: token }),
    }).catch(() => null);
    setBusy(false);
    const data = res ? ((await res.json().catch(() => ({}))) as { result?: Result; error?: string }) : {};
    if (res?.ok && data.result) return setDone(data.result);
    if (window.turnstile && widget.current) window.turnstile.reset(widget.current);
    if (siteKey) setToken("");
    setError(
      res?.status === 429
        ? "Za dużo prób z tego miejsca. Spróbuj za godzinę."
        : data.error === "turnstile"
          ? "Nie udało się potwierdzić, że nie jesteś robotem. Spróbuj jeszcze raz."
          : data.error === "bad-request"
            ? "Sprawdź pola formularza: imię, nazwisko, poprawny adres e-mail i obie zgody są wymagane."
            : "Nie udało się wysłać wniosku. Spróbuj ponownie za chwilę.",
    );
  }

  if (done === "ok")
    return (
      <div className="space-y-3 text-sm">
        <p className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100">
          Wniosek przyjęty. Dostaniesz maila na podany adres, gdy go rozpatrzymy.
        </p>
        <a href="/login" className="block text-center text-indigo-700 underline dark:text-indigo-400">Wróć do logowania</a>
      </div>
    );
  if (done) return <p className={alertBox}>{done === "full" ? "Brak wolnych miejsc. Spróbuj ponownie później." : "Zakładanie kont jest teraz wyłączone. Spróbuj ponownie później."}</p>;
  if (siteKey === null) return <p className={alertBox}>Zakładanie kont jest teraz niedostępne. Spróbuj ponownie później.</p>;

  return (
    <form onSubmit={submit} className="space-y-3 text-sm">
      {error && <p className={alertBox} role="alert">{error}</p>}
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          Imię *
          <input required maxLength={60} autoComplete="given-name" value={f.firstName} onChange={set("firstName")} className={input} />
        </label>
        <label className="block">
          Nazwisko *
          <input required maxLength={80} autoComplete="family-name" value={f.lastName} onChange={set("lastName")} className={input} />
        </label>
      </div>
      <label className="block">
        Adres e-mail konta Google *
        <input required type="email" maxLength={200} autoComplete="email" value={f.email} onChange={set("email")} className={input} placeholder="np. jan@gmail.com" />
        <span className="mt-1 block text-xs text-slate-500">Tym kontem Google będziesz się logować i podłączysz swoją pocztę i kalendarz.</span>
      </label>
      <label className="block">
        Telefon (opcjonalnie)
        <input type="tel" maxLength={30} autoComplete="tel" value={f.phone} onChange={set("phone")} className={input} />
      </label>
      <label className="block">
        Firma (opcjonalnie)
        <input maxLength={120} autoComplete="organization" value={f.company} onChange={set("company")} className={input} />
      </label>
      <label className="block">
        Do czego chcesz używać Daily Brief? (opcjonalnie)
        <textarea maxLength={500} rows={2} value={f.purpose} onChange={set("purpose")} className={input} />
      </label>
      <label className="flex items-start gap-2">
        <input type="checkbox" required checked={f.acceptTerms} onChange={set("acceptTerms")} className="mt-0.5 h-4 w-4" />
        <span>
          Akceptuję <a href="/regulamin" target="_blank" className="underline">regulamin</a>. *
        </span>
      </label>
      <label className="flex items-start gap-2">
        <input type="checkbox" required checked={f.acceptPrivacy} onChange={set("acceptPrivacy")} className="mt-0.5 h-4 w-4" />
        <span>
          Zapoznałem(-am) się z <a href="/prywatnosc" target="_blank" className="underline">polityką prywatności</a> i zgadzam się na przetwarzanie danych z formularza w celu rozpatrzenia wniosku i prowadzenia konta. *
        </span>
      </label>
      <div ref={box} className="min-h-[65px]" />
      <button className={primaryBtn} disabled={busy || !token || !f.acceptPrivacy || !f.acceptTerms}>
        {busy ? "Wysyłam…" : "Wyślij wniosek"}
      </button>
      <p className="text-center text-xs text-slate-500">Konto działa dopiero po akceptacji wniosku i potwierdzeniu adresu linkiem z maila.</p>
    </form>
  );
}
