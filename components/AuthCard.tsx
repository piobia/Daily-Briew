import { LogoMark } from "@/components/Logo";

/** Wspólna oprawa ekranów logowania: logo, nazwa, karta i stopka z polityką prywatności. */
export function AuthCard({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-[80dvh] flex-col items-center justify-center py-8">
      <div className="w-full max-w-sm">
        <div className="flex flex-col items-center text-center">
          <span className="grid h-20 w-20 place-items-center rounded-[1.75rem] bg-gradient-to-br from-indigo-500 to-indigo-900 text-white shadow-xl shadow-indigo-900/30">
            <LogoMark className="h-12 w-12" />
          </span>
          <p className="mt-5 text-3xl font-semibold tracking-tight">
            Daily<span className="text-indigo-600 dark:text-indigo-400">Brief</span>
          </p>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Twój prywatny brief dnia</p>
        </div>

        <section className="mt-10 rounded-3xl border border-slate-200/80 bg-white/90 p-6 shadow-xl shadow-slate-900/5 backdrop-blur dark:border-slate-800 dark:bg-slate-900/80 dark:shadow-black/30">
          <h1 className="text-xl font-semibold">{title}</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{subtitle}</p>
          <div className="mt-6">{children}</div>
        </section>

        <p className="mt-8 flex items-center justify-center gap-2 text-xs text-slate-400 dark:text-slate-500">
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <rect x="4" y="10" width="16" height="11" rx="2" />
            <path d="M8 10V7a4 4 0 0 1 8 0v3" />
          </svg>
          Dostęp tylko dla właściciela ·{" "}
          <a href="/prywatnosc" className="underline hover:text-slate-600 dark:hover:text-slate-300">
            Polityka prywatności
          </a>
        </p>
      </div>
    </div>
  );
}

export const primaryBtn =
  "flex w-full items-center justify-center gap-3 rounded-2xl bg-gradient-to-br from-indigo-500 to-indigo-700 px-5 py-3.5 font-medium text-white shadow-lg shadow-indigo-600/25 transition hover:from-indigo-600 hover:to-indigo-800 active:scale-[0.99] disabled:opacity-50";
export const secondaryBtn =
  "flex w-full items-center justify-center gap-3 rounded-2xl border border-slate-300 bg-white px-5 py-3.5 font-medium text-slate-800 shadow-sm transition hover:bg-slate-50 active:scale-[0.99] dark:border-slate-700 dark:bg-slate-950/40 dark:text-slate-100 dark:hover:bg-slate-800";
export const alertBox = "rounded-xl border border-amber-300/70 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-100";

export function FingerprintIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 11v3a8 8 0 0 1-1.5 4.7" />
      <path d="M8.5 9.5A4 4 0 0 1 16 11v1.5a12 12 0 0 1-.9 4.6" />
      <path d="M5.2 15.5A11 11 0 0 0 6 11a6 6 0 0 1 9-5.2" />
      <path d="M18 8.5a6 6 0 0 1 .9 3.2V13a15 15 0 0 1-.4 3.3" />
      <path d="M3.5 11A8.5 8.5 0 0 1 12 2.5c1.6 0 3.1.4 4.4 1.2" />
    </svg>
  );
}

export function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden>
      <path fill="#4285F4" d="M22.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h5.9a5 5 0 0 1-2.2 3.3v2.7h3.5c2.1-1.9 3.3-4.7 3.3-8.1Z" />
      <path fill="#34A853" d="M12 23c3 0 5.5-1 7.3-2.7l-3.5-2.7c-1 .7-2.3 1.1-3.8 1.1-2.9 0-5.4-2-6.3-4.6H2.1v2.8A11 11 0 0 0 12 23Z" />
      <path fill="#FBBC05" d="M5.7 14.1a6.6 6.6 0 0 1 0-4.2V7.1H2.1a11 11 0 0 0 0 9.8l3.6-2.8Z" />
      <path fill="#EA4335" d="M12 5.4c1.6 0 3.1.6 4.2 1.7l3.1-3.1A11 11 0 0 0 2.1 7.1l3.6 2.8C6.6 7.4 9.1 5.4 12 5.4Z" />
    </svg>
  );
}
