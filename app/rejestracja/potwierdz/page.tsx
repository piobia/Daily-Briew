import type { Metadata } from "next";
import { AuthCard, GoogleIcon, primaryBtn } from "@/components/AuthCard";
import { linkMatches, parseVerifyToken } from "@/lib/registration";
import { getHub } from "@/lib/store";

export const metadata: Metadata = { title: "Potwierdź konto · Daily Brief" };
export const dynamic = "force-dynamic";

/** Strona z linku w mailu o akceptacji wniosku. Samo otwarcie niczego nie zmienia: konto rusza po zalogowaniu Google. */
export default async function VerifyPage({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const { t } = await searchParams;
  const parsed = parseVerifyToken(t);
  const user = parsed ? await getHub().global.users.get(parsed.uid) : null;
  const valid = !!parsed && linkMatches(user, parsed.tokenHash);
  if (!valid || !t)
    return (
      <AuthCard title="Link nie działa" subtitle="Ten link wygasł, został już użyty albo jest niepełny.">
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Jeśli konto jest już aktywne, po prostu <a href="/login" className="text-indigo-700 underline dark:text-indigo-400">zaloguj się</a>. Jeśli link wygasł, poproś administratora o nowy.
        </p>
      </AuthCard>
    );
  const email = user!.emails[0];
  return (
    <AuthCard title="Potwierdź konto" subtitle="Ostatni krok: zaloguj się kontem Google, na które składałeś wniosek.">
      <div className="space-y-4">
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Konto: <b>{email}</b>. Po zalogowaniu ustawisz klucz dostępu (odcisk palca lub PIN) i podłączysz pocztę oraz kalendarz.
        </p>
        <a href={`/api/auth/login?verify=${encodeURIComponent(t)}`} className={primaryBtn}>
          <GoogleIcon />
          Potwierdź i zaloguj się przez Google
        </a>
      </div>
    </AuthCard>
  );
}
