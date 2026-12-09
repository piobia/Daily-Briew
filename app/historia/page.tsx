import type { Metadata } from "next";
import Link from "next/link";
import { BriefHistory } from "@/components/BriefHistory";
import { requireFullSession } from "@/lib/page-session";

export const metadata: Metadata = { title: "Historia · Brief" };

export default async function HistoryPage() {
  await requireFullSession();
  return (
    <div className="space-y-6">
      <header className="flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">Historia briefów</h1>
        <Link href="/" className="text-sm underline">
          Wróć
        </Link>
      </header>
      <BriefHistory />
    </div>
  );
}
