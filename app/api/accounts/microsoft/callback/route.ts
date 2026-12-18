import { type NextRequest } from "next/server";
import { ipLimited } from "@/lib/guard";
import { htmlEscape, simplePage } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * Etap 4: powrót z Microsoft. Jak przy Google: ciasteczko `SameSite=Strict` tu nie przychodzi
 * (nawigacja z login.microsoftonline.com), więc strona od razu wysyła kod formularzem z naszej
 * domeny do /api/accounts/microsoft/finish, gdzie sesja i `state` są sprawdzane.
 */
export async function GET(req: NextRequest) {
  const limited = await ipLimited(req);
  if (limited) return limited;
  const q = req.nextUrl.searchParams;
  const code = q.get("code") ?? "";
  const state = q.get("state") ?? "";
  const error = q.get("error") ? "1" : "";
  const body = `<p>Kończę podłączanie konta Microsoft…</p>
<form id="f" method="post" action="/api/accounts/microsoft/finish">
<input type="hidden" name="code" value="${htmlEscape(code)}">
<input type="hidden" name="state" value="${htmlEscape(state)}">
<input type="hidden" name="error" value="${error}">
<noscript><button type="submit">Kontynuuj</button></noscript>
</form>`;
  return simplePage(200, "Konto Microsoft", body, { progress: true, script: "document.getElementById('f').submit()" });
}
