import { redirect } from "next/navigation";
import { AuthCard } from "@/components/AuthCard";
import { PasskeyStep } from "@/components/PasskeyStep";
import { getPageSession } from "@/lib/page-session";

export default async function PasskeyPage() {
  const s = await getPageSession();
  if (!s) redirect("/login");
  if (s.record.stage === "full") redirect("/");
  if (s.record.stage !== "google") redirect("/login");
  return (
    <AuthCard title="Drugi składnik" subtitle="Potwierdź, że to Ty: odcisk palca, twarz albo PIN tego urządzenia.">
      <PasskeyStep />
    </AuthCard>
  );
}
