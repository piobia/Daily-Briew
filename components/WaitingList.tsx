"use client";
import { useEffect, useState } from "react";
import { getJson } from "@/lib/client/api";
import { trashThread } from "@/lib/client/trash";
import { suggestCommand } from "@/lib/client/speech";

type Mail = {
  accountId: string;
  threadId: string;
  from: string;
  subject: string;
  since: string;
  days: number;
};
type Account = { id: string; label: string; color: string; email: string };
type Data = {
  days: number;
  accounts: Account[];
  mails: Mail[];
  errors: { accountId: string }[];
};

function gmailLink(a: Account | undefined, threadId: string) {
  const user = a ? `?authuser=${encodeURIComponent(a.email)}` : "";
  return `https://mail.google.com/mail/${user}#all/${encodeURIComponent(threadId)}`;
}

/** Ważne maile, na które nie odpowiedziałeś od kilku dni. */
export function WaitingList() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState(false);
  const [gone, setGone] = useState<Set<string>>(new Set());

  useEffect(() => {
    getJson<Data>("/api/waiting").then((r) =>
      r.ok ? setData(r.data) : setError(true),
    );
  }, []);

  async function trash(m: Mail) {
    const e = await trashThread(m.accountId, m.threadId);
    if (!e) setGone((g) => new Set(g).add(m.threadId));
  }

  if (error)
    return (
      <p className="text-sm text-red-700 dark:text-red-400">
        Nie udało się sprawdzić skrzynki. Spróbuj za chwilę.
      </p>
    );
  if (!data)
    return <p className="text-sm text-slate-500">Sprawdzam skrzynkę…</p>;
  const mails = data.mails.filter((m) => !gone.has(m.threadId));
  const acc = new Map(data.accounts.map((a) => [a.id, a]));
  return (
    <div className="space-y-3">
      {data.errors.length > 0 && (
        <p className="text-sm text-amber-700 dark:text-amber-400">
          Nie udało się sprawdzić jednego z kont. Może trzeba je podłączyć
          ponownie.
        </p>
      )}
      {!mails.length && (
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Nic nie czeka. Na wszystkie ważne maile z ostatnich tygodni
          odpowiedziałeś.
        </p>
      )}
      <ul className="divide-y divide-slate-200 dark:divide-slate-800">
        {mails.map((m) => {
          const a = acc.get(m.accountId);
          return (
            <li key={m.threadId} className="py-3">
              <div className="flex items-start gap-2">
                <span
                  className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ background: a?.color ?? "#94a3b8" }}
                  aria-hidden
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{m.from}</p>
                  <p className="truncate text-sm text-slate-600 dark:text-slate-400">
                    {m.subject}
                  </p>
                  <p className="text-xs text-slate-500">
                    czeka {m.days} {m.days === 1 ? "dzień" : "dni"}
                    {a ? ` · ${a.label}` : ""}
                  </p>
                </div>
              </div>
              <div className="mt-2 flex flex-wrap gap-2 pl-4 text-sm">
                <a
                  href={gmailLink(a, m.threadId)}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-lg border border-slate-300 px-3 py-1 dark:border-slate-700"
                >
                  Otwórz w Gmailu
                </a>
                <button
                  type="button"
                  onClick={() =>
                    suggestCommand(
                      `Przygotuj wersję roboczą odpowiedzi do maila od ${m.from} „${m.subject}”`,
                    )
                  }
                  className="rounded-lg border border-slate-300 px-3 py-1 dark:border-slate-700"
                >
                  Szkic odpowiedzi
                </button>
                <button
                  type="button"
                  onClick={() => trash(m)}
                  className="rounded-lg border border-slate-300 px-3 py-1 text-red-700 dark:border-slate-700 dark:text-red-400"
                >
                  Do kosza
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
