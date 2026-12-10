import type { Metadata } from "next";
import { AccountsManager } from "@/components/AccountsManager";
import { PageTitle } from "@/components/Ui";
import { requireFullSession } from "@/lib/page-session";

export const metadata: Metadata = { title: "Konta · DailyBrief" };

export default async function AccountsPage({ searchParams }: { searchParams: Promise<{ wynik?: string }> }) {
  await requireFullSession();
  const { wynik } = await searchParams;
  return (
    <div className="space-y-6">
      <PageTitle lead="Konta Google, kalendarze, ważni nadawcy i wykluczenia.">Konta</PageTitle>
      <AccountsManager result={wynik} />
    </div>
  );
}
