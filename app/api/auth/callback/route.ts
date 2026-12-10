import { type NextRequest } from "next/server";
import { ipLimited } from "@/lib/guard";
import { htmlEscape, simplePage } from "@/lib/http";
import { newNonce } from "@/lib/security/headers";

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
  const nonce = newNonce();
  const body = `<p>Kończę logowanie…</p>
<form id="f" method="post" action="/api/auth/finish">
<input type="hidden" name="code" value="${htmlEscape(code)}">
<input type="hidden" name="state" value="${htmlEscape(state)}">
<noscript><button type="submit">Kontynuuj</button></noscript>
</form>
<script nonce="${nonce}">document.getElementById('f').submit()</script>`;
  const res = simplePage(200, "Briefly", body);
  res.headers.set(
    "Content-Security-Policy",
    `default-src 'none'; script-src 'nonce-${nonce}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
  );
  return res;
}
