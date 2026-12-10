import type { Metadata } from "next";
import { MeetingNote } from "@/components/MeetingNote";
import { PageTitle } from "@/components/Ui";
import { requireFullSession } from "@/lib/page-session";

export const metadata: Metadata = {
  title: "Notatka przed spotkaniem · DailyBrief",
};

export default async function NotePage({
  searchParams,
}: {
  searchParams: Promise<{ a?: string; c?: string; e?: string; play?: string }>;
}) {
  await requireFullSession();
  const { a, c, e, play } = await searchParams;
  return (
    <div className="space-y-6">
      <PageTitle>Przed spotkaniem</PageTitle>
      {a && c && e ? (
        <MeetingNote a={a} c={c} e={e} autoplay={play === "1"} />
      ) : (
        <p className="text-sm text-slate-500">Brak spotkania w adresie.</p>
      )}
    </div>
  );
}
