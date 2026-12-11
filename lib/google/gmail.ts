import { googleGet, googleWrite, mapLimit, type Fetcher } from "./http";

const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";

export type Sender = { name: string; address: string; domain: string };

export type MailMeta = {
  id: string;
  threadId: string;
  from: Sender;
  subject: string;
  date: Date;
  /** Fragment treści od Gmaila. Usuwany dla kont w trybie „tylko metadane”. */
  snippet: string | null;
  labelIds: string[];
};

export type GmailLabel = { id: string; name: string; type: "system" | "user" };

/** Nazwa etykiety w zapytaniu Gmaila: spacje i ukośniki jako myślniki, bez znaków składni zapytania. */
export function labelQueryName(name: string): string {
  return name
    .trim()
    .replace(/["(){}]/g, "")
    .replace(/[\s/:]+/g, "-")
    .toLowerCase();
}

/**
 * Zapytanie do listy maili: skrzynka odbiorcza (i wybrane etykiety), bez kategorii
 * Promocje, Społeczności i Aktualizacje, od podanej chwili.
 */
export function buildGmailQuery(p: { after: Date; labels?: string[] }): string {
  const labels = (p.labels ?? []).map(labelQueryName).filter(Boolean);
  const where = labels.length ? `{in:inbox ${labels.map((l) => `label:${l}`).join(" ")}}` : "in:inbox";
  const after = Math.floor(p.after.getTime() / 1000);
  return `${where} -category:promotions -category:social -category:updates after:${after}`;
}

/**
 * Kandydaci do przypomnienia „bez odpowiedzi”: skrzynka odbiorcza bez kategorii,
 * maile starsze niż `days` dni, ale nie starsze niż dwa tygodnie ponad to.
 */
export function buildFollowUpQuery(days: number): string {
  return `in:inbox -category:promotions -category:social -category:updates older_than:${days}d newer_than:${days + 14}d`;
}

/** „Jan Kowalski <jan@firma.pl>” → nazwa, adres, domena (małymi literami). */
export function parseFrom(header: string): Sender {
  const m = header.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  const address = (m ? m[2] : header).trim().toLowerCase();
  const name = (m ? m[1] : "").trim();
  const domain = address.includes("@") ? address.split("@").pop()! : "";
  return { name: name || address, address, domain };
}

type ListResponse = { messages?: { id: string; threadId: string }[] };
type MetaResponse = {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: { headers?: { name: string; value: string }[] };
};

export async function listLabels(fetcher: Fetcher, token: string): Promise<GmailLabel[]> {
  const r = await googleGet<{ labels?: GmailLabel[] }>(fetcher, token, `${GMAIL}/labels`, "gmail-labels");
  return (r.labels ?? []).map((l) => ({ id: l.id, name: l.name, type: l.type }));
}

export async function listMessages(fetcher: Fetcher, token: string, q: string, max = 50): Promise<MailMeta[]> {
  const list = await googleGet<ListResponse>(
    fetcher,
    token,
    `${GMAIL}/messages?${new URLSearchParams({ q, maxResults: String(max) })}`,
    "gmail-list",
  );
  const ids = list.messages ?? [];
  return mapLimit(ids, 5, async ({ id }) => {
    const params = new URLSearchParams({ format: "metadata" });
    for (const h of ["From", "Subject", "Date"]) params.append("metadataHeaders", h);
    const m = await googleGet<MetaResponse>(fetcher, token, `${GMAIL}/messages/${encodeURIComponent(id)}?${params}`, "gmail-get");
    return toMailMeta(m);
  });
}

export function toMailMeta(m: MetaResponse): MailMeta {
  const header = (n: string) => m.payload?.headers?.find((h) => h.name.toLowerCase() === n.toLowerCase())?.value ?? "";
  return {
    id: m.id,
    threadId: m.threadId,
    from: parseFrom(header("From")),
    subject: header("Subject") || "(bez tematu)",
    date: new Date(Number(m.internalDate ?? 0)),
    snippet: m.snippet ?? null,
    labelIds: m.labelIds ?? [],
  };
}

type Part = { mimeType?: string; body?: { data?: string }; parts?: Part[] };

function decodeBase64Url(data: string): string {
  return Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
}

function findPart(p: Part | undefined, mime: string): Part | null {
  if (!p) return null;
  if (p.mimeType === mime && p.body?.data) return p;
  for (const c of p.parts ?? []) {
    const f = findPart(c, mime);
    if (f) return f;
  }
  return null;
}

/** HTML → zwykły tekst: bez stylów, skryptów i znaczników, z podstawowymi encjami. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(style|script|head)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Tekst maila: text/plain, a gdy go brak, HTML zamieniony na tekst. Obcięty do maxChars. */
export function messageText(payload: Part | undefined, maxChars = 4000): string | null {
  const plain = findPart(payload, "text/plain");
  const html = plain ? null : findPart(payload, "text/html");
  const raw = plain ? decodeBase64Url(plain.body!.data!) : html ? htmlToText(decodeBase64Url(html.body!.data!)) : null;
  if (!raw) return null;
  const text = raw.replace(/\r\n/g, "\n").trim();
  return text.length > maxChars ? `${text.slice(0, maxChars)}…` : text;
}

export async function getMessageText(fetcher: Fetcher, token: string, id: string, maxChars = 4000): Promise<string | null> {
  const m = await googleGet<{ payload?: Part }>(fetcher, token, `${GMAIL}/messages/${encodeURIComponent(id)}?format=full`, "gmail-full");
  return messageText(m.payload, maxChars);
}

/** Ostatnia wiadomość wątku z nagłówkami potrzebnymi do odpowiedzi i sprawdzenia wykluczeń. */
export type ThreadMessage = MailMeta & {
  messageIdHeader: string | null;
  references: string | null;
  replyTo: string | null;
  text: string | null;
};

type FullMessage = MetaResponse & { payload?: Part & { headers?: { name: string; value: string }[] } };

export async function getThreadLatest(fetcher: Fetcher, token: string, threadId: string, maxChars = 4000): Promise<ThreadMessage | null> {
  const t = await googleGet<{ messages?: FullMessage[] }>(
    fetcher,
    token,
    `${GMAIL}/threads/${encodeURIComponent(threadId)}?format=full`,
    "gmail-thread",
  );
  // Ostatnia wiadomość, która nie jest naszą wersją roboczą.
  const msgs = (t.messages ?? []).filter((m) => !(m.labelIds ?? []).includes("DRAFT"));
  const m = msgs[msgs.length - 1];
  if (!m) return null;
  const header = (n: string) => m.payload?.headers?.find((h) => h.name.toLowerCase() === n.toLowerCase())?.value ?? null;
  return {
    ...toMailMeta(m),
    messageIdHeader: header("Message-ID"),
    references: header("References"),
    replyTo: header("Reply-To"),
    text: messageText(m.payload, maxChars),
  };
}

function oneLine(s: string): string {
  return s.replace(/[\r\n]+/g, " ").trim();
}

function encodeHeader(s: string): string {
  const v = oneLine(s);
  return /^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${Buffer.from(v, "utf8").toString("base64")}?=`;
}

/** Wiadomość RFC 2822 odpowiedzi (w wątku: In-Reply-To i References). */
export function buildReplyMime(p: { to: string; subject: string; inReplyTo: string | null; references: string | null; body: string }): string {
  const subject = /^re:/i.test(p.subject.trim()) ? p.subject : `Re: ${p.subject}`;
  const refs = [p.references, p.inReplyTo].filter(Boolean).map((r) => oneLine(r!)).join(" ");
  const lines = [
    `To: ${oneLine(p.to)}`,
    `Subject: ${encodeHeader(subject)}`,
    ...(p.inReplyTo ? [`In-Reply-To: ${oneLine(p.inReplyTo)}`] : []),
    ...(refs ? [`References: ${refs}`] : []),
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(p.body.replace(/\r?\n/g, "\r\n"), "utf8").toString("base64").replace(/.{76}/g, "$&\r\n"),
  ];
  return lines.join("\r\n");
}

/**
 * Tworzy WYŁĄCZNIE wersję roboczą odpowiedzi (drafts.create). Aplikacja nie ma
 * kodu wysyłki: wysłać możesz tylko Ty, ręcznie w Gmailu.
 */
export async function createReplyDraft(fetcher: Fetcher, token: string, threadId: string, mime: string): Promise<string | null> {
  const raw = Buffer.from(mime, "utf8").toString("base64url");
  const r = await googleWrite<{ id?: string }>(fetcher, token, "POST", `${GMAIL}/drafts`, "gmail-draft", { message: { raw, threadId } });
  return r?.id ?? null;
}

/** Jedna wiadomość: metadane (do sprawdzenia wykluczeń) i tekst. */
export async function getMessageWithText(fetcher: Fetcher, token: string, id: string, maxChars = 8000): Promise<MailMeta & { text: string | null }> {
  const m = await googleGet<MetaResponse & { payload?: Part & { headers?: { name: string; value: string }[] } }>(
    fetcher,
    token,
    `${GMAIL}/messages/${encodeURIComponent(id)}?format=full`,
    "gmail-full",
  );
  return { ...toMailMeta(m), text: messageText(m.payload, maxChars) };
}

/** Przenosi cały wątek do kosza (Gmail usuwa go sam po 30 dniach; do tego czasu można go przywrócić). */
export async function trashThread(fetcher: Fetcher, token: string, threadId: string): Promise<void> {
  await googleWrite(fetcher, token, "POST", `${GMAIL}/threads/${encodeURIComponent(threadId)}/trash`, "gmail-trash");
}

/** Ostatnia (nie robocza) wiadomość wątku, same nagłówki: do sprawdzenia, czy odpowiedziałeś. */
export async function getThreadLastMeta(fetcher: Fetcher, token: string, threadId: string): Promise<(MailMeta & { count: number }) | null> {
  const params = new URLSearchParams({ format: "metadata" });
  for (const h of ["From", "Subject", "Date"]) params.append("metadataHeaders", h);
  const t = await googleGet<{ messages?: MetaResponse[] }>(fetcher, token, `${GMAIL}/threads/${encodeURIComponent(threadId)}?${params}`, "gmail-thread-meta");
  const msgs = (t.messages ?? []).filter((m) => !(m.labelIds ?? []).includes("DRAFT"));
  const last = msgs[msgs.length - 1];
  return last ? { ...toMailMeta(last), count: msgs.length } : null;
}

/** Adresy z nagłówków wiadomości (Od, Do, DW) do podpowiedzi kontaktów. Tylko nagłówki, bez treści. */
export async function listMessageAddresses(fetcher: Fetcher, token: string, q: string, max = 100): Promise<Sender[]> {
  const list = await googleGet<ListResponse>(fetcher, token, `${GMAIL}/messages?${new URLSearchParams({ q, maxResults: String(max) })}`, "gmail-list");
  const per = await mapLimit(list.messages ?? [], 5, async ({ id }) => {
    const params = new URLSearchParams({ format: "metadata" });
    for (const h of ["From", "To", "Cc"]) params.append("metadataHeaders", h);
    const m = await googleGet<MetaResponse>(fetcher, token, `${GMAIL}/messages/${encodeURIComponent(id)}?${params}`, "gmail-get");
    return (m.payload?.headers ?? []).filter((h) => /^(from|to|cc)$/i.test(h.name)).flatMap((h) => splitAddresses(h.value));
  });
  return per.flat();
}

/** „Anna Nowak <anna@firma.pl>, jan@firma.pl” → lista nadawców (przecinki w cudzysłowie są częścią nazwy). */
export function splitAddresses(header: string): Sender[] {
  const parts = header.match(/(?:"[^"]*"|[^,])+/g) ?? [];
  return parts.map((p) => parseFrom(p.trim())).filter((s) => s.address.includes("@"));
}
