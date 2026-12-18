"use client";
import { useCallback, useEffect, useState } from "react";
import type { AccountView } from "@/lib/accounts/view";
import { FiltersForm } from "./SettingsForms";
import { getJson, getSession, send } from "@/lib/client/api";

const RESULT: Record<string, { text: string; tone: "ok" | "warn" }> = {
  polaczono: { text: "Konto podłączone.", tone: "ok" },
  "brak-uprawnien": {
    text: "Konto podłączone, ale nie wszystkie uprawnienia zostały przyznane. Dotknij „Podłącz ponownie” i zaznacz wszystkie pola na ekranie zgody.",
    tone: "warn",
  },
  blad: { text: "Nie udało się podłączyć konta. Spróbuj ponownie.", tone: "warn" },
  przerwano: { text: "Podłączanie konta przerwano. Nic nie zostało zmienione.", tone: "warn" },
};

const SCOPE_NAMES: Record<string, string> = {
  "https://www.googleapis.com/auth/gmail.readonly": "odczyt Gmaila",
  "https://www.googleapis.com/auth/gmail.compose": "wersje robocze",
  "https://www.googleapis.com/auth/gmail.modify": "przenoszenie maili do kosza",
  "https://www.googleapis.com/auth/calendar.events": "wydarzenia kalendarza",
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly": "lista kalendarzy",
  "https://www.googleapis.com/auth/gmail.send": "wysyłka zaproszeń na spotkanie",
  "Mail.Read": "odczyt poczty Outlook",
  "Calendars.ReadWrite": "kalendarz Outlook",
};

const OPTIONAL_NAMES: Record<string, string> = {
  compose: "wersje robocze odpowiedzi",
  modify: "przenoszenie maili do kosza",
  send: "wysyłka zaproszeń na spotkanie",
};

const btn = "rounded-xl border border-slate-300 px-3 py-1.5 text-sm dark:border-slate-700";
const card = "rounded-3xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70";

export function AccountsManager({ result }: { result?: string }) {
  const [csrf, setCsrf] = useState("");
  const [accounts, setAccounts] = useState<AccountView[] | null>(null);
  const [microsoft, setMicrosoft] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const banner = result ? RESULT[result] : undefined;

  const load = useCallback(() => {
    getJson<{ accounts: AccountView[] }>("/api/accounts").then((r) => setAccounts(r.ok ? r.data.accounts : []));
  }, []);

  useEffect(() => {
    getSession().then((s) => setCsrf(s?.csrfToken ?? ""));
    getJson<{ accounts: AccountView[]; microsoft?: boolean }>("/api/accounts").then((r) => {
      setAccounts(r.ok ? r.data.accounts : []);
      setMicrosoft(r.ok && r.data.microsoft === true);
    });
  }, []);

  async function connect(provider: "google" | "microsoft" = "google") {
    setMsg(null);
    const r = await send<{ url?: string }>("POST", provider === "microsoft" ? "/api/accounts/microsoft/connect" : "/api/accounts/connect", csrf, {});
    if (r.ok && r.data.url) window.location.assign(r.data.url);
    else setMsg("Nie udało się rozpocząć podłączania.");
  }

  return (
    <div className="space-y-6">
      {banner && (
        <p
          className={
            banner.tone === "ok"
              ? "rounded-lg bg-emerald-100 p-3 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100"
              : "rounded-lg bg-amber-100 p-3 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100"
          }
        >
          {banner.text}
        </p>
      )}
      <section className={card}>
        <h2 className="font-medium">Konta Google z danymi</h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Z tych kont aplikacja czyta Gmaila i Kalendarz. Na ekranie Google wybierz konto i zaznacz wszystkie uprawnienia. Jeśli
          zobaczysz „Google nie zweryfikował tej aplikacji”, wybierz „Zaawansowane”, a potem „Przejdź do Brief”.
        </p>
        <button onClick={() => connect()} disabled={!csrf} className="mt-4 rounded-xl bg-indigo-700 px-4 py-2 text-white disabled:opacity-50">
          Podłącz konto Google
        </button>
        {msg && <p className="mt-2 text-sm">{msg}</p>}
      </section>
      {microsoft && (
        <section className={card}>
          <h2 className="font-medium">Konta Microsoft (Outlook)</h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Outlook.com, Hotmail albo Microsoft 365. Aplikacja czyta pocztę i kalendarz tak samo jak z Gmaila. Logujesz się dalej przez
            Google; konto Microsoft jest tylko źródłem danych.
          </p>
          <button onClick={() => connect("microsoft")} disabled={!csrf} className="mt-4 rounded-xl bg-sky-700 px-4 py-2 text-white disabled:opacity-50">
            Podłącz konto Microsoft
          </button>
        </section>
      )}
      {accounts === null && <p className="text-slate-500">Wczytuję…</p>}
      {accounts?.length === 0 && <p className="text-slate-500">Nie masz jeszcze podłączonych kont.</p>}
      {accounts?.map((a) => (
        <AccountCard key={a.id} account={a} csrf={csrf} onChange={load} />
      ))}
      <FiltersForm />
    </div>
  );
}

function AccountCard({ account, csrf, onChange }: { account: AccountView; csrf: string; onChange: () => void }) {
  const [label, setLabel] = useState(account.label);
  const [labels, setLabels] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function patch(body: Record<string, unknown>) {
    setBusy(true);
    const r = await send("PATCH", `/api/accounts/${account.id}`, csrf, body);
    setBusy(false);
    setNote(r.ok ? "Zapisano." : "Nie udało się zapisać.");
    onChange();
  }

  async function refreshCalendars() {
    setBusy(true);
    const r = await getJson(`/api/accounts/${account.id}/calendars`);
    setBusy(false);
    setNote(r.ok ? "Lista kalendarzy odświeżona." : r.status === 409 ? "Konto wymaga ponownego podłączenia." : `Błąd ${brand}.`);
    onChange();
  }

  async function loadLabels() {
    const r = await getJson<{ labels: string[] }>(`/api/accounts/${account.id}/labels`);
    if (r.ok) setLabels(r.data.labels);
    else setNote(r.status === 409 ? "Konto wymaga ponownego podłączenia." : "Nie udało się pobrać etykiet.");
  }

  const ms = account.provider === "microsoft";
  const brand = ms ? "Microsoft" : "Google";

  async function disconnect() {
    if (!confirm(`Odłączyć ${account.email}? Aplikacja straci dostęp do poczty i kalendarza tego konta.`)) return;
    setBusy(true);
    await send("DELETE", `/api/accounts/${account.id}`, csrf);
    setBusy(false);
    onChange();
  }

  async function reconnect(feature?: string) {
    const r = await send<{ url?: string }>("POST", ms ? "/api/accounts/microsoft/connect" : "/api/accounts/connect", csrf, {
      loginHint: account.email,
      ...(feature ? { feature } : {}),
    });
    if (r.ok && r.data.url) window.location.assign(r.data.url);
  }

  return (
    <section className={card} style={{ borderLeft: `6px solid ${account.color}` }}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-medium">{account.label}</h2>
        <span className="text-sm text-slate-500">{account.email}</span>
      </div>
      {account.status === "needs_reconnect" && (
        <p className="mt-2 rounded-lg bg-amber-100 p-2 text-sm text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">
          {brand} cofnął dostęp do tego konta.{" "}
          <button onClick={() => reconnect()} className="underline">
            Podłącz ponownie
          </button>
        </p>
      )}
      {account.missingScopes.length > 0 && (
        <p className="mt-2 text-sm text-amber-700 dark:text-amber-300">
          Brakuje uprawnień: {account.missingScopes.map((s) => SCOPE_NAMES[s] ?? s).join(", ")}.{" "}
          <button onClick={() => reconnect()} className="underline">
            Podłącz ponownie
          </button>
        </p>
      )}

      {account.optionalMissing.length > 0 && (
        <div className="mt-3 text-sm text-slate-600 dark:text-slate-400">
          <p>Dodatkowe uprawnienia, o które prosimy dopiero, gdy chcesz z nich skorzystać:</p>
          <ul className="mt-1 space-y-1">
            {account.optionalMissing.map((f) => (
              <li key={f} className="flex flex-wrap items-center gap-2">
                <span>{OPTIONAL_NAMES[f] ?? f}</span>
                <button onClick={() => reconnect(f)} className="underline">
                  Włącz
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <label className="text-sm" htmlFor={`label-${account.id}`}>
          Nazwa
        </label>
        <input
          id={`label-${account.id}`}
          value={label}
          maxLength={40}
          onChange={(e) => setLabel(e.target.value)}
          className="rounded-lg border border-slate-300 bg-transparent px-2 py-1 dark:border-slate-700"
        />
        <input
          type="color"
          aria-label="Kolor"
          defaultValue={account.color}
          onBlur={(e) => e.target.value !== account.color && patch({ color: e.target.value })}
          className="h-8 w-10 rounded"
        />
        <button disabled={busy || !label.trim()} onClick={() => patch({ label })} className={btn}>
          Zapisz nazwę
        </button>
      </div>

      <label className="mt-4 flex items-start gap-2 text-sm">
        <input type="checkbox" checked={account.metadataOnly} disabled={busy} onChange={(e) => patch({ metadataOnly: e.target.checked })} className="mt-1" />
        <span>
          Tylko metadane: z tego konta do briefu trafia wyłącznie nadawca i temat, bez fragmentu i treści maili.
        </span>
      </label>

      <h3 className="mt-5 text-sm font-medium">Kalendarze w briefie</h3>
      <ul className="mt-2 space-y-1 text-sm">
        {account.calendars.length === 0 && <li className="text-slate-500">Brak listy. Kliknij „Odśwież kalendarze”.</li>}
        {account.calendars.map((c) => (
          <li key={c.id}>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={c.selected}
                disabled={busy}
                onChange={(e) => patch({ calendars: [{ id: c.id, selected: e.target.checked }] })}
              />
              {c.name}
              {c.primary && <span className="text-slate-500">(główny)</span>}
            </label>
          </li>
        ))}
      </ul>

      {!ms && <h3 className="mt-5 text-sm font-medium">Etykiety Gmaila w briefie (oprócz skrzynki odbiorczej)</h3>}
      {ms ? null : labels === null ? (
        <p className="mt-1 text-sm text-slate-500">
          {account.gmailLabels.length ? account.gmailLabels.join(", ") : "Tylko skrzynka odbiorcza."}{" "}
          <button onClick={loadLabels} className="underline">
            Zmień
          </button>
        </p>
      ) : (
        <ul className="mt-2 space-y-1 text-sm">
          {labels.length === 0 && <li className="text-slate-500">To konto nie ma własnych etykiet.</li>}
          {labels.map((name) => (
            <li key={name}>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={account.gmailLabels.includes(name)}
                  disabled={busy}
                  onChange={(e) =>
                    patch({ gmailLabels: e.target.checked ? [...account.gmailLabels, name] : account.gmailLabels.filter((l) => l !== name) })
                  }
                />
                {name}
              </label>
            </li>
          ))}
        </ul>
      )}

      {note && <p className="mt-3 text-sm">{note}</p>}
      <div className="mt-5 flex flex-wrap gap-2">
        <button disabled={busy} onClick={refreshCalendars} className={btn}>
          Odśwież kalendarze
        </button>
        <button disabled={busy} onClick={disconnect} className={`${btn} text-red-700 dark:text-red-400`}>
          Odłącz konto
        </button>
      </div>
    </section>
  );
}
