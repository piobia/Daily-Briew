import type { Metadata } from "next";
import { AssistantModelSwitch } from "@/components/AssistantModelSwitch";
import { AssistantTimings } from "@/components/AssistantTimings";
import { BargeInSetting } from "@/components/BargeInSetting";
import { MailSignature } from "@/components/MailSignature";
import { SpeedControl } from "@/components/SpeedControl";
import { card, PageTitle } from "@/components/Ui";
import { VoiceSettings } from "@/components/VoiceSettings";
import { requireFullSession } from "@/lib/page-session";

export const metadata: Metadata = { title: "Asystent · DailyBrief" };

export default async function AssistantSettingsPage() {
  await requireFullSession();
  return (
    <div className="space-y-6">
      <PageTitle lead="Model, głos lektora, szybkość mowy i stopka maili.">Asystent</PageTitle>
      <section className={card}>
        <h2 className="font-medium">Model asystenta</h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">Dotyczy rozmowy z asystentem. Zmiana zapisuje się od razu. Ten sam przełącznik jest na ekranie głównym.</p>
        <AssistantModelSwitch large />
      </section>
      <section className={`${card} flex items-center justify-between gap-4`}>
        <span>
          <span className="block font-medium">Szybkość mowy</span>
          <span className="block text-sm text-slate-600 dark:text-slate-400">Dotknij, żeby zmienić. Ten sam przycisk jest w lewym górnym rogu.</span>
        </span>
        <SpeedControl />
      </section>
      <BargeInSetting />
      <VoiceSettings />
      <MailSignature />
      <AssistantTimings />
    </div>
  );
}
