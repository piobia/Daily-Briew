import { getSession, send } from "./api";

type ActionView = { id: string; status: string; result: string | null };

/**
 * Wątek do kosza Gmaila z listy maili: serwer tworzy oczekującą akcję (wykluczenia i uprawnienia
 * sprawdza tam), a dotknięcie przycisku jest jej jedynym potwierdzeniem przez /api/actions/{id}/confirm.
 * Zwraca null przy sukcesie albo zdanie do pokazania.
 */
export async function trashThread(accountId: string, threadId: string): Promise<string | null> {
  const csrf = (await getSession())?.csrfToken ?? "";
  const r = await send<{ action: ActionView | null; note: string | null }>("POST", "/api/review", csrf, { action: "trash", thread: { accountId, threadId } });
  if (!r.ok) return "Nie udało się.";
  if (!r.data.action) return r.data.note ?? "Nie udało się.";
  const c = await send<{ state: string; action: ActionView }>("POST", `/api/actions/${r.data.action.id}/confirm`, csrf, { step: 0 });
  if (!c.ok) return "Nie udało się przenieść do kosza.";
  return c.data.state === "done" ? null : (c.data.action.result ?? "Nie udało się.");
}
