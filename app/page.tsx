import { BriefHistory } from "@/components/BriefHistory";
import { BriefNow } from "@/components/BriefNow";
import { CommandBar } from "@/components/CommandBar";
import { LogoutButton } from "@/components/SecuritySettings";
import { card } from "@/components/Ui";
import { VoiceSettings } from "@/components/VoiceSettings";
import { requireFullSession } from "@/lib/page-session";

const SHORTCUT_NOTES: Record<string, string> = {
  "brief-teraz": "Kliknij „Brief teraz” poniżej.",
};

function greeting(now: Date): string {
  const h = Number(new Intl.DateTimeFormat("pl-PL", { timeZone: "Europe/Warsaw", hour: "numeric", hourCycle: "h23" }).format(now));
  return h < 5 ? "Dobranoc" : h < 12 ? "Dzień dobry" : h < 18 ? "Miłego popołudnia" : "Dobry wieczór";
}

export default async function Home({ searchParams }: { searchParams: Promise<{ akcja?: string }> }) {
  await requireFullSession();
  const { akcja } = await searchParams;
  const note = akcja ? SHORTCUT_NOTES[akcja] : null;
  const now = new Date();
  const today = now.toLocaleDateString("pl-PL", { timeZone: "Europe/Warsaw", weekday: "long", day: "numeric", month: "long" });
  return (
    <div className="space-y-5">
      <div className="text-center">
        <p className="text-sm uppercase tracking-wide text-slate-500">{today}</p>
        <p className="mt-1 text-xl font-medium">{greeting(now)}</p>
      </div>
      {note && <p className="rounded-xl bg-indigo-100 p-3 text-indigo-900 dark:bg-indigo-900/40 dark:text-indigo-100">{note}</p>}

      <section className={card}>
        <h2 className="font-medium">Twoje briefy</h2>
        <div className="mt-3">
          <BriefNow />
        </div>
        <div className="mt-4">
          <BriefHistory limit={4} />
        </div>
      </section>

      <CommandBar autoFocus={akcja === "mow"} />

      <VoiceSettings />

      <div className="flex justify-center pt-2">
        <LogoutButton />
      </div>
    </div>
  );
}
