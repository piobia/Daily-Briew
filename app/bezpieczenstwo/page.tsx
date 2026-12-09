import type { Metadata } from "next";
import { SecuritySettings } from "@/components/SecuritySettings";
import { PageTitle } from "@/components/Ui";
import { requireFullSession } from "@/lib/page-session";

export const metadata: Metadata = { title: "Bezpieczeństwo · DailyBrief" };

export default async function SecurityPage() {
  await requireFullSession();
  return (
    <div className="space-y-6">
      <PageTitle>Bezpieczeństwo</PageTitle>
      <SecuritySettings />
    </div>
  );
}
