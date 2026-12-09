import { redirect } from "next/navigation";
import { PasskeyStep } from "@/components/PasskeyStep";
import { getPageSession } from "@/lib/page-session";

export default async function PasskeyPage() {
  const s = await getPageSession();
  if (!s) redirect("/login");
  if (s.record.stage === "full") redirect("/");
  if (s.record.stage !== "google") redirect("/login");
  return (
    <div className="mt-[15vh] space-y-6">
      <h1 className="text-2xl font-semibold">Drugi składnik</h1>
      <PasskeyStep />
    </div>
  );
}
