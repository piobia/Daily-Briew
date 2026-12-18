/**
 * Link do wątku w przeglądarkowej poczcie konta. Gmail: wątek na właściwym koncie (authuser).
 * Outlook (etap 4): Graph nie daje stabilnego linku do rozmowy, więc otwieramy skrzynkę odbiorczą
 * (Outlook.com dla kont osobistych, Outlook w Microsoft 365 dla firmowych).
 */
const PERSONAL_MS = /@(outlook|hotmail|live|msn)\.[a-z.]+$/i;

export type LinkAccount = { email: string; provider?: string };

export function mailWebUrl(a: LinkAccount | undefined, threadId: string): string {
  if (a?.provider === "microsoft") return PERSONAL_MS.test(a.email) ? "https://outlook.live.com/mail/0/inbox" : "https://outlook.office.com/mail/inbox";
  const user = a ? `?authuser=${encodeURIComponent(a.email)}` : "";
  return `https://mail.google.com/mail/${user}#all/${encodeURIComponent(threadId)}`;
}

/** Nazwa poczty do przycisku „Otwórz w …”. */
export function mailAppName(a: LinkAccount | undefined): string {
  return a?.provider === "microsoft" ? "Outlooku" : "Gmailu";
}
