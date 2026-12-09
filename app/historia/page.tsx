import type { Metadata } from "next";
import { BriefHistory } from "@/components/BriefHistory";
import { PageTitle } from "@/components/Ui";
import { requireFullSession } from "@/lib/page-session";

export const metadata: Metadata = { title: "Historia · DailyBrief" };

export default async function HistoryPage() {
  await requireFullSession();
  return (
    <div className="space-y-6">
      <PageTitle>Historia briefów</PageTitle>
      <BriefHistory />
    </div>
  );
}
