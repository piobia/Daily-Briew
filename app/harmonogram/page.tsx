import type { Metadata } from "next";
import Link from "next/link";
import { PushManager, ScheduleManager } from "@/components/ScheduleManager";
import { requireFullSession } from "@/lib/page-session";

export const metadata: Metadata = { title: "Harmonogram · Brief" };

export default async function SchedulePage() {
  await requireFullSession();
  return (
    <div className="space-y-6">
      <header className="flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">Harmonogram i powiadomienia</h1>
        <Link href="/" className="text-sm underline">
          Wróć
        </Link>
      </header>
      <ScheduleManager />
      <PushManager />
    </div>
  );
}
