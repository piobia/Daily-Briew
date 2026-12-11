"use client";

export type SessionInfo = { stage: "google" | "full"; email: string | null; csrfToken: string; hasPasskey: boolean; passkeyCount: number };

export async function getSession(): Promise<SessionInfo | null> {
  const res = await fetch("/api/session", { cache: "no-store" });
  return res.ok ? ((await res.json()) as SessionInfo) : null;
}

/** POST z tokenem CSRF z bieżącej sesji. */
export async function post<T = unknown>(url: string, csrfToken: string, body?: unknown): Promise<{ ok: boolean; status: number; data: T }> {
  return send<T>("POST", url, csrfToken, body);
}

export async function getJson<T>(url: string): Promise<{ ok: boolean; status: number; data: T }> {
  const res = await fetch(url, { cache: "no-store" });
  const data = (await res.json().catch(() => ({}))) as T;
  return { ok: res.ok, status: res.status, data };
}

/** Żądanie zmieniające stan (POST, PATCH, DELETE) z tokenem CSRF. */
export async function send<T = unknown>(
  method: "POST" | "PATCH" | "DELETE",
  url: string,
  csrfToken: string,
  body?: unknown,
): Promise<{ ok: boolean; status: number; data: T }> {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T;
  return { ok: res.ok, status: res.status, data };
}

export function deviceLabel(): string {
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return "Android";
  if (/Windows/i.test(ua)) return "Windows";
  if (/Mac OS/i.test(ua)) return "Mac";
  return "Urządzenie";
}

/**
 * POST z odpowiedzią w strumieniu (NDJSON): `{t:"text",d}` kawałki tekstu, potem `{t:"done",r}`
 * albo `{t:"error",status}`. Gdy serwer odpowie zwykłym JSON-em (np. błąd sesji), zachowuje się jak send().
 */
export async function sendStream<T = unknown>(
  url: string,
  csrfToken: string,
  body: unknown,
  onText: (delta: string) => void,
): Promise<{ ok: boolean; status: number; data: T }> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/x-ndjson", "X-CSRF-Token": csrfToken },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, status: 0, data: {} as T };
  }
  if (!res.ok || !res.body || !(res.headers.get("content-type") ?? "").includes("ndjson")) {
    const data = (await res.json().catch(() => ({}))) as T;
    return { ok: res.ok, status: res.status, data };
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let result: { ok: boolean; status: number; data: T } = { ok: false, status: 502, data: {} as T };
  const handle = (line: string) => {
    if (!line.trim()) return;
    let msg: { t?: string; d?: string; r?: T; status?: number };
    try {
      msg = JSON.parse(line) as typeof msg;
    } catch {
      return;
    }
    if (msg.t === "text" && msg.d) onText(msg.d);
    else if (msg.t === "done" && msg.r) result = { ok: true, status: 200, data: msg.r };
    else if (msg.t === "error") result = { ok: false, status: msg.status ?? 502, data: {} as T };
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        handle(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
      }
    }
    handle(buf + dec.decode());
  } catch {
    // Zerwane połączenie: bez wyniku końcowego to błąd.
  }
  return result;
}
