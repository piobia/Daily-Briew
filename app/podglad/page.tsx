import type { Metadata } from "next";
import Link from "next/link";
import { DataPreview } from "@/components/DataPreview";
import { requireFullSession } from "@/lib/page-session";

export const metadata: Metadata = { title: "Podgląd danych · Brief" };

export default async function PreviewPage() {
  await requireFullSession();
  return (
    <div className="space-y-6">
      <header className="flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">Podgląd danych</h1>
        <Link href="/" className="text-sm underline">
          Wróć
        </Link>
      </header>
      <p className="text-sm text-slate-600 dark:text-slate-400">
        To są dane, z których od etapu 3 powstanie brief. Wykluczone maile są już odfiltrowane i nigdzie nie trafiają.
      </p>
      <DataPreview />
    </div>
  );
}
