import { alertBox, AuthCard, GoogleIcon, primaryBtn } from "@/components/AuthCard";
import { PasskeyUnlock } from "@/components/PasskeyUnlock";

const ERRORS: Record<string, string> = {
  sesja: "Sesja logowania wygasła albo jest nieprawidłowa. Spróbuj jeszcze raz.",
  google: "Nie udało się dokończyć logowania w Google. Spróbuj jeszcze raz.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ blad?: string }> }) {
  const { blad } = await searchParams;
  const error = blad ? ERRORS[blad] : null;
  return (
    <AuthCard title="Zaloguj się" subtitle="Zaloguj się kontem Google. Jeśli masz na tym urządzeniu passkey, możesz też użyć odcisku palca lub PIN-u.">
      <div className="space-y-4">
        {error && <p className={alertBox}>{error}</p>}
        {/* Zwykły link (GET): logowanie zaczyna się od przekierowania do Google. */}
        <a href="/api/auth/login" className={primaryBtn}>
          <GoogleIcon />
          Zaloguj się przez Google
        </a>
        <div className="flex items-center gap-3 text-xs uppercase tracking-wider text-slate-400">
          <span className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
          albo passkeyem
          <span className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
        </div>
        <PasskeyUnlock secondary />
      </div>
    </AuthCard>
  );
}
