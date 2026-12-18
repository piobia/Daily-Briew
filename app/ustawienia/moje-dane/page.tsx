import type { Metadata } from "next";
import { MyData } from "@/components/MyData";
import { PageTitle } from "@/components/Ui";
import { requireFullSession } from "@/lib/page-session";

export const metadata: Metadata = { title: "Moje dane · DailyBrief" };

export default async function MyDataPage() {
  await requireFullSession();
  return (
    <div className="space-y-6">
      <PageTitle lead="Twój profil, dzisiejsze limity, pobranie i usunięcie danych.">Moje dane</PageTitle>
      <MyData />
    </div>
  );
}
