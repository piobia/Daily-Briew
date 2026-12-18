import type { Metadata } from "next";
import { AuthCard } from "@/components/AuthCard";
import { RegisterForm } from "@/components/RegisterForm";
import { getConfig } from "@/lib/config";
import { registrationConfig } from "@/lib/registration";
import { getHub } from "@/lib/store";

export const metadata: Metadata = { title: "Załóż konto · Daily Brief" };
export const dynamic = "force-dynamic";

export default async function RegisterPage() {
  const cfg = getConfig();
  const conf = await registrationConfig(getHub().global);
  // Lokalnie (magazyn w pamięci) bez kluczy formularz działa bez Turnstile.
  const siteKey = cfg.turnstile?.siteKey ?? (cfg.store === "memory" ? "" : null);
  return (
    <AuthCard title="Załóż konto" subtitle="Wypełnij wniosek. Po jego akceptacji dostaniesz maila z linkiem, który uruchomi konto.">
      {conf.open ? (
        <RegisterForm siteKey={siteKey} />
      ) : (
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Zakładanie kont jest teraz wyłączone. Zajrzyj tu później.{" "}
          <a href="/login" className="text-indigo-700 underline dark:text-indigo-400">Wróć do logowania</a>
        </p>
      )}
    </AuthCard>
  );
}
