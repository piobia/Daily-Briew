import type { Metadata } from "next";
import Link from "next/link";
import { BriefView } from "@/components/BriefView";
import { CommandBar } from "@/components/CommandBar";
import { requireFullSession } from "@/lib/page-session";

export const metadata: Metadata = { title: "Brief" };

export default async function BriefPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ play?: string }> }) {
  await requireFullSession();
  const { id } = await params;
  // ?play=1: otwarte z przycisku „Odtwórz” w powiadomieniu.
  const autoPlay = (await searchParams).play === "1";
  return (
    <div className="space-y-6">
      <header className="flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">Brief</h1>
        <Link href="/" className="text-sm underline">
          Wróć
        </Link>
      </header>
      <BriefView id={id} autoPlay={autoPlay} />
      <CommandBar />
    </div>
  );
}
