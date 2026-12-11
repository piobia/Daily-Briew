import { googleWrite, type Fetcher } from "../google/http";

/**
 * JEDYNE miejsce w aplikacji, które wysyła maile (decyzja Piotra z 2026-12-10, tylko zakładka
 * „Spotkanie”). Wołane wyłącznie z wykonania potwierdzonej akcji (send_meeting_request, book_meeting,
 * cancel_request, cancel_meeting, remind_meeting) z treścią z szablonu albo poprawioną przez
 * użytkownika na ekranie przed potwierdzeniem. Test no-email-send pilnuje,
 * żeby wysyłka nie pojawiła się w innym pliku.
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

export async function sendMeetingMail(fetcher: Fetcher, token: string, p: { to: string; subject: string; body: string }): Promise<void> {
  const raw = Buffer.from(plainMime(p), "utf8").toString("base64url");
  await googleWrite(fetcher, token, "POST", "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", "gmail-meeting-mail", { raw });
}
