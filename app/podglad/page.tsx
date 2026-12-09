import type { Metadata } from "next";
import { DataPreview } from "@/components/DataPreview";
import { PageTitle } from "@/components/Ui";
import { requireFullSession } from "@/lib/page-session";

export const metadata: Metadata = { title: "Podgląd danych · DailyBrief" };

export default async function PreviewPage() {
  await requireFullSession();
  return (
    <div className="space-y-6">
      <PageTitle>Podgląd danych</PageTitle>
      <p className="text-sm text-slate-600 dark:text-slate-400">
        To są dane, z których powstaje brief. Wykluczone maile są już odfiltrowane i nigdzie nie trafiają.
      </p>
      <DataPreview />
    </div>
  );
}
