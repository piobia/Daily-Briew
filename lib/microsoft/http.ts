import { calendarChanged } from "../google/calendar-cache";
import { ProviderApiError } from "../providers/types";
import type { Fetcher } from "../google/http";

export const GRAPH = "https://graph.microsoft.com/v1.0";
/** Strefa w zapytaniach i zapisach (Graph przyjmuje nazwy Windows). Ta sama co Europe/Warsaw. */
export const MS_TZ = "Central European Standard Time";

/** Błąd wywołania Microsoft Graph. Treść odpowiedzi nie jest zachowywana (może zawierać dane). */
export class MicrosoftApiError extends ProviderApiError {
  constructor(status: number, api: string) {
    super(status, api, "microsoft");
    this.name = "MicrosoftApiError";
  }
}

function url(path: string) {
  return path.startsWith("https://") ? path : `${GRAPH}${path}`;
}

export async function graphGet<T>(fetcher: Fetcher, token: string, path: string, api: string, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetcher(url(path), { headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...headers } });
  if (!res.ok) throw new MicrosoftApiError(res.status, api);
  return (await res.json()) as T;
}

/** Wszystkie strony listy (@odata.nextLink), najwyżej `max` elementów. */
export async function graphList<T>(fetcher: Fetcher, token: string, path: string, api: string, max = 500, headers: Record<string, string> = {}): Promise<T[]> {
  const out: T[] = [];
  let next: string | undefined = path;
  while (next && out.length < max) {
    const page: { value?: T[]; "@odata.nextLink"?: string } = await graphGet(fetcher, token, next, api, headers);
    out.push(...(page.value ?? []));
    next = page["@odata.nextLink"];
  }
  return out.slice(0, max);
}

export async function graphWrite<T>(fetcher: Fetcher, token: string, method: "POST" | "PATCH" | "DELETE", path: string, api: string, body?: unknown): Promise<T | null> {
  if (api.startsWith("calendar")) calendarChanged();
  const res = await fetcher(url(path), {
    method,
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new MicrosoftApiError(res.status, api);
  if (res.status === 202 || res.status === 204) return null;
  const text = await res.text();
  return text ? (JSON.parse(text) as T) : null;
}

/** Data jako czas lokalny w Warszawie „YYYY-MM-DDTHH:mm:ss” (dla pól dateTime + timeZone). */
export function warsawLocal(d: Date): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Warsaw", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
}
