import { SCOPE } from "../accounts/connect";
import { sendAccountMail } from "../meeting/send-mail";
import { openAccount, providerOf, type ProviderDeps } from "../providers";
import type { AccountRecord, RegistrationRecord, UserRecord } from "../store/types";
import { errorFields, log } from "../log";

/**
 * Maile do osób, które złożyły wniosek o konto. Wysyłane ze skrzynki właściciela (konto Google z uprawnieniem
 * wysyłania), wyłącznie po jego kliknięciu „Akceptuj” albo „Odrzuć” w panelu Użytkownicy. Treść z szablonu.
 */

/** Konto właściciela, z którego można wysłać mail (Google z uprawnieniem wysyłania). */
export function senderAccount(accounts: AccountRecord[]): AccountRecord | null {
  return accounts.find((a) => a.status === "ok" && providerOf(a) === "google" && a.grantedScopes.includes(SCOPE.gmailSend)) ?? null;
}

export function acceptMail(user: Pick<UserRecord, "emails" | "profile">, link: string) {
  const name = user.profile?.firstName ? ` ${user.profile.firstName}` : "";
  const email = user.emails[0];
  return {
    to: email,
    subject: "Twoje konto w Daily Brief zostało zaakceptowane",
    body: [
      `Dzień dobry${name},`,
      "",
      "Twój wniosek o konto w Daily Brief został zaakceptowany.",
      "",
      `Aby aktywować konto, otwórz poniższy link i zaloguj się kontem Google ${email}. Link jest ważny 7 dni i działa jeden raz.`,
      "",
      link,
      "",
      "Jeśli to nie Ty składałeś wniosek, zignoruj tę wiadomość: bez kliknięcia linku konto nie zostanie uruchomione.",
      "",
      "Pozdrawiam",
      "Daily Brief",
    ].join("\n"),
  };
}

export function rejectMail(req: Pick<RegistrationRecord, "email" | "firstName">) {
  return {
    to: req.email,
    subject: "Twój wniosek o konto w Daily Brief",
    body: [
      `Dzień dobry ${req.firstName},`,
      "",
      "Dziękujemy za zainteresowanie Daily Brief. Niestety nie możemy teraz założyć Ci konta.",
      "Dane podane w formularzu zostały usunięte.",
      "",
      "Pozdrawiam",
      "Daily Brief",
    ].join("\n"),
  };
}

export type MailOutcome = "sent" | "no-sender" | "failed";

/** Wysyła mail z konta właściciela. Nie rzuca wyjątkiem: wynik trafia do panelu (link można też skopiować). */
export async function sendFromOwner(deps: ProviderDeps, accounts: AccountRecord[], mail: { to: string; subject: string; body: string }): Promise<MailOutcome> {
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
