import type { Metadata } from "next";
import { AutoMode } from "@/components/AutoMode";
import { requireFullSession } from "@/lib/page-session";

export const metadata: Metadata = { title: "Tryb auto · DailyBrief" };

export default async function AutoPage() {
  await requireFullSession();
  return <AutoMode />;
}
