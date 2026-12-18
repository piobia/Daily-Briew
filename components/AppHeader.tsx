"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Brand } from "@/components/Logo";
import { SpeedControl } from "@/components/SpeedControl";
import { ThemeControl } from "@/components/ThemeControl";

/** Strony bez zalogowanej sesji: bez zębatki i strzałki. */
const PUBLIC = ["/login", "/passkey", "/prywatnosc", "/regulamin", "/rejestracja", "/spotkanie/"];

const iconBtn =
  "grid h-10 w-10 place-items-center rounded-full text-slate-600 transition hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100";

/** Nagłówek: strzałka wstecz, tryb jazdy (auto) i szybkość mowy po lewej, logo DailyBrief na środku, zębatka ustawień po prawej. */
export function AppHeader() {
  const path = usePathname();
  const isPublic = PUBLIC.some((p) => path.startsWith(p));
  const back = !isPublic && path !== "/" ? (path.startsWith("/ustawienia/") || SETTINGS_CHILDREN.includes(path) ? "/ustawienia" : "/") : null;
  // Ekrany logowania mają własne, większe logo.
  if (path.startsWith("/login") || path.startsWith("/passkey") || path.startsWith("/rejestracja")) return null;
  return (
    <header className="relative mb-8 flex h-12 items-center justify-between">
      <div className="flex items-center gap-1">
        {back && (
          <Link href={back} className={iconBtn} aria-label="Wróć">
            <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </Link>
        )}
        {!isPublic && path !== "/jazda" && (
          <Link href="/jazda" className={iconBtn} aria-label="Tryb jazdy" title="Tryb jazdy">
            <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M5 17h14M6 17v2M18 17v2M4 13l2-5a2 2 0 0 1 2-1.4h8A2 2 0 0 1 18 8l2 5v4H4zM8 14h.01M16 14h.01" />
            </svg>
          </Link>
        )}
        {!isPublic && <SpeedControl />}
      </div>
      <Link href={isPublic ? "/login" : "/"} className="absolute left-1/2 -translate-x-1/2" aria-label="DailyBrief, strona główna">
        <Brand compact={!isPublic} />
      </Link>
      <div className="flex items-center">
        {!isPublic && <ThemeControl />}
        {!isPublic && (
          <Link href="/ustawienia" className={iconBtn} aria-label="Ustawienia" aria-current={path === "/ustawienia" ? "page" : undefined}>
            <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
            </svg>
          </Link>
        )}
      </div>
    </header>
  );
}

const SETTINGS_CHILDREN = ["/konta", "/bezpieczenstwo", "/podglad"];
