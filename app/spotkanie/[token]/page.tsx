import type { Metadata } from "next";
import { MeetingAnswer } from "@/components/MeetingAnswer";
import { publicMeeting } from "@/lib/meeting/request";
import { getHub } from "@/lib/store";
import { getConfig } from "@/lib/config";
import { storesForMeetingToken } from "@/lib/meeting/public-stores";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Wybierz termin spotkania", robots: { index: false, follow: false } };

/** Strona dla osoby zaproszonej: bez logowania, dostęp tylko przez token z linku. */
export default async function MeetingAnswerPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const stores = await storesForMeetingToken(getHub(), getConfig(), token);
  const m = stores ? await publicMeeting(stores, token, new Date()) : null;
  return (
    <div className="mx-auto max-w-lg space-y-5">
      {!m ? (
        <div className="rounded-3xl border border-slate-200 bg-white/80 p-6 text-center dark:border-slate-800 dark:bg-slate-900/70">
          <h1 className="text-xl font-semibold">Ten link już nie działa</h1>
          <p className="mt-2 text-slate-600 dark:text-slate-400">Prośba wygasła albo została odwołana. Napisz bezpośrednio do osoby, która Cię zaprosiła.</p>
        </div>
      ) : (
        <MeetingAnswer token={token} meeting={m} />
      )}
    </div>
  );
}
