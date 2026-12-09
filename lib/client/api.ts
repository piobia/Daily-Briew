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
