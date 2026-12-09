import type { Metadata } from "next";
import Link from "next/link";
import { AccountsManager } from "@/components/AccountsManager";
import { VoiceSettings } from "@/components/VoiceSettings";
import { requireFullSession } from "@/lib/page-session";

export const metadata: Metadata = { title: "Konta · Brief" };

export default async function AccountsPage({ searchParams }: { searchParams: Promise<{ wynik?: string }> }) {
  await requireFullSession();
  const { wynik } = await searchParams;
  return (
    <div className="space-y-6">
      <header className="flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">Konta i filtry</h1>
        <Link href="/" className="text-sm underline">
          Wróć
        </Link>
      </header>
      <AccountsManager result={wynik} />
      <VoiceSettings />
    </div>
  );
}
