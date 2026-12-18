import { type NextRequest } from "next/server";
import { ipLimited } from "@/lib/guard";
import { htmlEscape, simplePage } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * Powrót z Google. Ciasteczko `SameSite=Strict` NIE przychodzi tutaj, bo to
 * nawigacja z accounts.google.com. Strona od razu wysyła kod formularzem
 * z naszej domeny do /api/auth/finish: to już żądanie same-site, więc
 * przeglądarka dołącza ciasteczko i można sprawdzić `state`.
 */
export async function GET(req: NextRequest) {
  const limited = await ipLimited(req);
  if (limited) return limited;
  const q = req.nextUrl.searchParams;
  if (q.get("error")) {
    // Np. anulowanie na ekranie zgody. Przy podłączaniu konta wracasz do listy kont.
    return simplePage(
      400,
      "Przerwano",
      `<p>Google nie dokończył autoryzacji.</p><p><a href="/konta">Wróć do kont</a> · <a href="/login">Logowanie</a></p>`,
    );
  }
  const code = q.get("code") ?? "";
  const state = q.get("state") ?? "";
  const body = `<p>Kończę logowanie…</p>
<form id="f" method="post" action="/api/auth/finish">
<input type="hidden" name="code" value="${htmlEscape(code)}">
<input type="hidden" name="state" value="${htmlEscape(state)}">
<noscript><button type="submit">Kontynuuj</button></noscript>
</form>`;
  return simplePage(200, "Logowanie", body, { progress: true, script: "document.getElementById('f').submit()" });
}
