import type { Metadata } from "next";
import { CommandBar } from "@/components/CommandBar";
import { PageTitle, card } from "@/components/Ui";
import { WaitingList } from "@/components/WaitingList";
import { requireFullSession } from "@/lib/page-session";

export const metadata: Metadata = {
  title: "Czekają na odpowiedź · DailyBrief",
};

export default async function WaitingPage() {
  await requireFullSession();
  return (
    <div className="space-y-6">
      <PageTitle lead="Ważne maile (VIP albo oznaczone przez Gmaila), w których ostatnie słowo należy do kogoś innego.">
        Czekają na odpowiedź
      </PageTitle>
      <CommandBar />
      <section className={card}>
        <WaitingList />
      </section>
    </div>
  );
}
