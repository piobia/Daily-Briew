import type { Metadata } from "next";
import { ExtrasSettings } from "@/components/ExtrasSettings";
import { PushManager } from "@/components/ScheduleManager";
import { PageTitle } from "@/components/Ui";
import { requireFullSession } from "@/lib/page-session";

export const metadata: Metadata = { title: "Powiadomienia · DailyBrief" };

export default async function NotificationsPage() {
  await requireFullSession();
  return (
    <div className="space-y-6">
      <PageTitle lead="Powiadomienia na telefon i przypomnienia.">Powiadomienia</PageTitle>
      <PushManager />
      <ExtrasSettings />
    </div>
  );
}
