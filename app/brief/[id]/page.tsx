import type { Metadata } from "next";
import Link from "next/link";
import { BriefView } from "@/components/BriefView";
import { requireFullSession } from "@/lib/page-session";

export const metadata: Metadata = { title: "Brief" };

export default async function BriefPage({ params }: { params: Promise<{ id: string }> }) {
  await requireFullSession();
  const { id } = await params;
  return (
    <div className="space-y-6">
      <header className="flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">Brief</h1>
        <Link href="/" className="text-sm underline">
          Wróć
        </Link>
      </header>
      <BriefView id={id} />
    </div>
  );
}
