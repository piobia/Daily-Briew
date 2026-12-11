import { calendarChanged } from "./calendar-cache";
/** Błąd wywołania API Google. Treść odpowiedzi nie jest zachowywana (może zawierać dane). */
export class GoogleApiError extends Error {
  constructor(
    readonly status: number,
    readonly api: string,
  ) {
    super(`google-api-${api}-${status}`);
    this.name = "GoogleApiError";
  }
  get code() {
    return this.status;
  }
}

export type Fetcher = typeof fetch;

export async function googleGet<T>(fetcher: Fetcher, accessToken: string, url: string, api: string): Promise<T> {
  const res = await fetcher(url, { headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" } });
  if (!res.ok) throw new GoogleApiError(res.status, api);
  return (await res.json()) as T;
}

/** Wykonuje zadania z ograniczoną równoległością (oszczędnie dla limitów API Google). */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** Zapis do API Google (POST/PATCH/DELETE). Zwraca JSON albo null przy pustej odpowiedzi (204). */
export async function googleWrite<T>(
  fetcher: Fetcher,
  accessToken: string,
  method: "POST" | "PATCH" | "DELETE",
  url: string,
  api: string,
  body?: unknown,
): Promise<T | null> {
  if (api.startsWith("calendar")) calendarChanged();
  const res = await fetcher(url, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new GoogleApiError(res.status, api);
  if (res.status === 204) return null;
  const text = await res.text();
  return text ? (JSON.parse(text) as T) : null;
}
