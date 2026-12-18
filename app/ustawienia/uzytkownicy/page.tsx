import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/Ui";
import { UsersAdmin } from "@/components/UsersAdmin";
import { requireFullSession } from "@/lib/page-session";
import { OWNER_ID } from "@/lib/users";

export const metadata: Metadata = { title: "Użytkownicy · DailyBrief" };

export default async function UsersPage() {
  const { uid } = await requireFullSession();
  if (uid !== OWNER_ID) notFound();
  return (
    <div className="space-y-6">
      <PageTitle lead="Wnioski o konto, konta innych osób i liczba miejsc. Nie widzisz tu niczego z ich poczty ani kalendarza.">Użytkownicy</PageTitle>
      <UsersAdmin />
    </div>
  );
}
