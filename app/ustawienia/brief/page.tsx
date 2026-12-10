import type { Metadata } from "next";
import { ScheduleManager } from "@/components/ScheduleManager";
import { BriefOptionsForm } from "@/components/SettingsForms";
import { PageTitle } from "@/components/Ui";
import { requireFullSession } from "@/lib/page-session";

export const metadata: Metadata = { title: "Brief · DailyBrief" };

export default async function BriefSettingsPage() {
  await requireFullSession();
  return (
    <div className="space-y-6">
      <PageTitle lead="Kiedy powstaje brief i co w nim jest.">Brief</PageTitle>
      <ScheduleManager />
      <BriefOptionsForm />
    </div>
  );
}
