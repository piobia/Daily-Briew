import type { Metadata } from "next";
import { PushManager, ScheduleManager } from "@/components/ScheduleManager";
import { PageTitle } from "@/components/Ui";
import { requireFullSession } from "@/lib/page-session";

export const metadata: Metadata = { title: "Harmonogram · DailyBrief" };

export default async function SchedulePage() {
  await requireFullSession();
  return (
    <div className="space-y-6">
      <PageTitle>Harmonogram i powiadomienia</PageTitle>
      <ScheduleManager />
      <PushManager />
    </div>
  );
}
