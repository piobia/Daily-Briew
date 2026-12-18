import { SCOPE } from "../accounts/connect";
import { sendAccountMail } from "../meeting/send-mail";
import { openAccount, providerOf, type ProviderDeps } from "../providers";
import type { AccountRecord, RegistrationRecord, UserRecord } from "../store/types";
import { errorFields, log } from "../log";
import { ADMIN } from "../legal";

/**
 * Maile do osób, które złożyły wniosek o konto. Wysyłane ze skrzynki właściciela (konto Google z uprawnieniem
 * wysyłania), wyłącznie po jego kliknięciu „Akceptuj” albo „Odrzuć” w panelu Użytkownicy. Treść z szablonu.
 */

/** Konto właściciela, z którego można wysłać mail (Google z uprawnieniem wysyłania). */
export function senderAccount(accounts: AccountRecord[]): AccountRecord | null {
  return accounts.find((a) => a.status === "ok" && providerOf(a) === "google" && a.grantedScopes.includes(SCOPE.gmailSend)) ?? null;
}

export type AccountMail = { to: string; subject: string; text: string; html: string };

const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * Wiadomość w oprawie Daily Brief: logo (obrazek z aplikacji, z tekstem zastępczym), treść, przycisk,
 * stopka z kontaktem. Tabele i style w atrybutach, bo tak to rozumieją programy pocztowe.
 */
export function brandedHtml(p: { origin: string; title: string; paragraphs: string[]; button?: { label: string; url: string }; note: string }): string {
  const para = (t: string) => `<p style="margin:0 0 16px;font-size:16px;line-height:1.55;color:#1e293b">${esc(t)}</p>`;
  const button = p.button
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px"><tr><td style="border-radius:14px;background:#4f46e5">
<a href="${esc(p.button.url)}" style="display:inline-block;padding:14px 26px;font-size:16px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:14px">${esc(p.button.label)}</a>
</td></tr></table>
<p style="margin:0 0 16px;font-size:13px;line-height:1.5;color:#64748b">Jeśli przycisk nie działa, skopiuj ten adres do przeglądarki:<br><a href="${esc(p.button.url)}" style="color:#4f46e5;word-break:break-all">${esc(p.button.url)}</a></p>`
    : "";
  return `<!DOCTYPE html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(p.title)}</title></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px">
<tr><td align="center" style="padding:0 0 20px">
<img src="${esc(p.origin)}/icons/icon-192-v2.png" width="64" height="64" alt="Daily Brief" style="display:block;border:0;border-radius:16px">
<p style="margin:12px 0 0;font-size:24px;font-weight:600;color:#0f172a">Daily<span style="color:#4f46e5">Brief</span></p>
<p style="margin:4px 0 0;font-size:13px;color:#64748b">Twój prywatny brief dnia</p>
</td></tr>
<tr><td style="background:#ffffff;border-radius:24px;padding:32px 28px;border:1px solid #e2e8f0">
<h1 style="margin:0 0 20px;font-size:20px;line-height:1.3;color:#0f172a">${esc(p.title)}</h1>
${p.paragraphs.map(para).join("\n")}
${button}
<p style="margin:8px 0 0;padding-top:16px;border-top:1px solid #e2e8f0;font-size:13px;line-height:1.5;color:#64748b">${esc(p.note)} <a href="mailto:${esc(ADMIN.email)}" style="color:#4f46e5">${esc(ADMIN.email)}</a>.</p>
</td></tr>
<tr><td align="center" style="padding:20px 8px 0;font-size:12px;line-height:1.5;color:#94a3b8">
${esc(ADMIN.company)} · ${esc(ADMIN.address)}<br>
<a href="${esc(p.origin)}/regulamin" style="color:#94a3b8">Regulamin</a> · <a href="${esc(p.origin)}/prywatnosc" style="color:#94a3b8">Polityka prywatności</a>
</td></tr>
</table></td></tr></table></body></html>`;
}

const NOT_YOU = "Jeśli to nie Ty składałeś wniosek, nie klikaj linku: bez tego konto nie zostanie uruchomione. W razie wątpliwości skontaktuj się z nami:";

export function acceptMail(user: Pick<UserRecord, "emails" | "profile">, link: string, origin: string): AccountMail {
  const name = user.profile?.firstName ? ` ${user.profile.firstName}` : "";
  const email = user.emails[0];
  const paragraphs = [
    `Dzień dobry${name},`,
    "Twój wniosek o konto w Daily Brief został zaakceptowany.",
    `Aby aktywować konto, kliknij przycisk poniżej i zaloguj się kontem Google ${email}. Link jest ważny 7 dni i działa jeden raz.`,
  ];
  return {
    to: email,
    subject: "Twoje konto w Daily Brief zostało zaakceptowane",
    text: [...paragraphs.flatMap((p) => [p, ""]), link, "", `${NOT_YOU} ${ADMIN.email}.`, "", "Pozdrawiamy", "Zespół Daily Brief"].join("\n"),
    html: brandedHtml({ origin, title: "Konto zaakceptowane", paragraphs, button: { label: "Aktywuj konto", url: link }, note: NOT_YOU }),
  };
}

export function rejectMail(req: Pick<RegistrationRecord, "email" | "firstName">, origin: string): AccountMail {
  const paragraphs = [
    `Dzień dobry ${req.firstName},`,
    "Dziękujemy za zainteresowanie Daily Brief. Niestety nie możemy teraz założyć Ci konta.",
    "Dane podane w formularzu zostały usunięte.",
  ];
  const note = "Masz pytania? Napisz do nas:";
  return {
    to: req.email,
    subject: "Twój wniosek o konto w Daily Brief",
    text: [...paragraphs.flatMap((p) => [p, ""]), `${note} ${ADMIN.email}.`, "", "Pozdrawiamy", "Zespół Daily Brief"].join("\n"),
    html: brandedHtml({ origin, title: "Wniosek o konto", paragraphs, note }),
  };
}

export type MailOutcome = "sent" | "no-sender" | "failed";

/** Wysyła mail z konta właściciela. Nie rzuca wyjątkiem: wynik trafia do panelu (link można też skopiować). */
export async function sendFromOwner(deps: ProviderDeps, accounts: AccountRecord[], mail: AccountMail): Promise<MailOutcome> {
  const account = senderAccount(accounts);
  if (!account) return "no-sender";
  try {
    const opened = await openAccount(deps, account);
    await sendAccountMail(opened, mail);
    log("INFO", "registration.mail.sent");
    return "sent";
  } catch (err) {
    log("WARNING", "registration.mail.failed", errorFields(err));
    return "failed";
  }
}
