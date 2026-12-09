import { PasskeyUnlock } from "@/components/PasskeyUnlock";

const ERRORS: Record<string, string> = {
  sesja: "Sesja logowania wygasła albo jest nieprawidłowa. Spróbuj jeszcze raz.",
  google: "Nie udało się dokończyć logowania w Google. Spróbuj jeszcze raz.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ blad?: string }> }) {
  const { blad } = await searchParams;
  const error = blad ? ERRORS[blad] : null;
  return (
    <div className="mt-[8vh] space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">Zaloguj się</h1>
      <p className="text-slate-600 dark:text-slate-400">Prywatna aplikacja. Na znanym urządzeniu wystarczy odcisk palca lub PIN, na nowym zaloguj się kontem Google z listy dozwolonych.</p>
      {error && <p className="rounded-lg bg-amber-100 p-3 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">{error}</p>}
      <PasskeyUnlock />
      {/* Zwykły link (GET): logowanie zaczyna się od przekierowania do Google. */}
      <a
        href="/api/auth/login"
        className="inline-block rounded-xl border border-slate-300 px-5 py-3 font-medium dark:border-slate-700"
      >
        Zaloguj się przez Google (nowe urządzenie)
      </a>
      <p className="text-sm">
        <a href="/prywatnosc" className="text-slate-500 underline">Polityka prywatności</a>
      </p>
    </div>
  );
}
