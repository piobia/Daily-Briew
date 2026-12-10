import type { Metadata } from "next";
import { DriveMode } from "@/components/DriveMode";
import { requireFullSession } from "@/lib/page-session";

export const metadata: Metadata = { title: "Jazda · DailyBrief" };

export default async function DrivePage() {
  await requireFullSession();
  return <DriveMode />;
}
