import { randomBytes } from "node:crypto";
import { GoogleApiError, googleWrite } from "../google/http";
import { graphWrite, MicrosoftApiError } from "../microsoft/http";
import { credentialsOf } from "../providers";
import type { OpenedAccount } from "../providers/types";

/**
 * JEDYNE miejsce w aplikacji, które wysyła maile (decyzja Piotra z 2026-12-10, tylko zakładka
 * „Spotkanie”). Wołane wyłącznie z wykonania potwierdzonej akcji (send_meeting_request, book_meeting,
 * cancel_request, cancel_meeting, remind_meeting) z treścią z szablonu albo poprawioną przez
 * użytkownika na ekranie przed potwierdzeniem. Test no-email-send pilnuje,
 * żeby wysyłka nie pojawiła się w innym pliku.
 *
 * Drugi wyjątek (decyzja Piotra z 2026-12-18, zakładanie kont): po kliknięciu „Akceptuj” / „Odrzuć”
 * w panelu Użytkownicy aplikacja wysyła ze skrzynki właściciela mail do osoby, która złożyła wniosek
 * (sendAccountMail, wołane wyłącznie z lib/registration/mail.ts, treść z szablonu).
 */

const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ").trim();
const header = (s: string) => {
  const v = oneLine(s);
  return /^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${Buffer.from(v, "utf8").toString("base64")}?=`;
};

export function plainMime(p: { to: string; subject: string; body: string }): string {
  return [
    `To: ${oneLine(p.to)}`,
    `Subject: ${header(p.subject)}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(p.body.replace(/\r?\n/g, "\r\n"), "utf8").toString("base64").replace(/.{76}/g, "$&\r\n"),
  ].join("\r\n");
}

export type MailAttachment = { name: string; type: string; data: Buffer };

const b64lines = (b: Buffer) => b.toString("base64").replace(/.{76}/g, "$&\r\n");

/** Mail z jednym załącznikiem (agenda spotkania). */
export function mixedMime(p: { to: string; subject: string; body: string }, file: MailAttachment, boundary = `b_${randomBytes(12).toString("hex")}`): string {
  const name = header(file.name.replace(/"/g, ""));
  return [
    `To: ${oneLine(p.to)}`,
    `Subject: ${header(p.subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    b64lines(Buffer.from(p.body.replace(/\r?\n/g, "\r\n"), "utf8")),
    `--${boundary}`,
    `Content-Type: ${oneLine(file.type)}; name="${name}"`,
    `Content-Disposition: attachment; filename="${name}"`,
    "Content-Transfer-Encoding: base64",
    "",
    b64lines(file.data),
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

export async function sendMeetingMail(account: OpenedAccount, p: { to: string; subject: string; body: string }, file?: MailAttachment | null): Promise<void> {
  // Wysyłka zależy od dostawcy konta: Gmail API albo Microsoft Graph (etap 4).
  const cred = credentialsOf(account);
  if (!cred) throw new Error("send-unsupported");
  const { fetcher, token } = cred;
  if (account.provider === "microsoft") return sendViaGraph(fetcher, token, p, file);
  if (account.provider !== "google") throw new Error("send-unsupported");
  if (!file) {
    const raw = Buffer.from(plainMime(p), "utf8").toString("base64url");
    await googleWrite(fetcher, token, "POST", "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", "gmail-meeting-mail", { raw });
    return;
  }
  // Duży mail: przesyłanie „media” (do 35 MB), bez kodowania całości w JSON.
  const res = await fetcher("https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=media", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "message/rfc822", Accept: "application/json" },
    body: mixedMime(p, file),
  });
  if (!res.ok) throw new GoogleApiError(res.status, "gmail-meeting-mail");
}

/** Outlook przyjmuje załącznik w jednym żądaniu do 3 MB; większy wymagałby szkicu w skrzynce, więc odmawiamy. */
export const OUTLOOK_MAX_ATTACHMENT = 3 * 1024 * 1024;

async function sendViaGraph(fetcher: typeof fetch, token: string, p: { to: string; subject: string; body: string }, file?: MailAttachment | null) {
  if (file && file.data.length > OUTLOOK_MAX_ATTACHMENT) throw new MicrosoftApiError(413, "outlook-meeting-mail");
  const message = {
    subject: oneLine(p.subject),
    body: { contentType: "Text", content: p.body },
    toRecipients: [{ emailAddress: { address: oneLine(p.to) } }],
    ...(file
      ? { attachments: [{ "@odata.type": "#microsoft.graph.fileAttachment", name: file.name.replace(/"/g, ""), contentType: oneLine(file.type), contentBytes: file.data.toString("base64") }] }
      : {}),
  };
  await graphWrite(fetcher, token, "POST", "/me/sendMail", "outlook-meeting-mail", { message, saveToSentItems: true });
}

/** Mail z wersją tekstową i HTML (klient pocztowy wybiera lepszą). Treść w base64, więc polskie znaki są bezpieczne. */
export function alternativeMime(p: { to: string; subject: string; text: string; html: string }, boundary = `a_${randomBytes(12).toString("hex")}`): string {
  return [
    `To: ${oneLine(p.to)}`,
    `Subject: ${header(p.subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    b64lines(Buffer.from(p.text.replace(/\r?\n/g, "\r\n"), "utf8")),
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    b64lines(Buffer.from(p.html, "utf8")),
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

/** Mail o wniosku o konto (akceptacja z linkiem weryfikacyjnym albo odmowa). Tylko z lib/registration/mail.ts. */
export async function sendAccountMail(account: OpenedAccount, p: { to: string; subject: string; text: string; html: string }): Promise<void> {
  const cred = credentialsOf(account);
  if (account.provider !== "google" || !cred) throw new Error("send-unsupported");
  const raw = Buffer.from(alternativeMime(p), "utf8").toString("base64url");
  await googleWrite(cred.fetcher, cred.token, "POST", "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", "gmail-account-mail", { raw });
}
