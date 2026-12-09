/** Stopka: numer wersji (kolejne wdrożenie), commit i data wydania aktualizacji. */
export function AppVersion() {
  const build = process.env.NEXT_PUBLIC_APP_BUILD ?? "lokalna";
  const sha = process.env.NEXT_PUBLIC_APP_SHA ?? "";
  const at = process.env.NEXT_PUBLIC_APP_BUILT_AT;
  const date = at ? new Date(at).toLocaleString("pl-PL", { timeZone: "Europe/Warsaw", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
  return (
    <footer className="mt-10 text-center text-xs text-slate-400 dark:text-slate-600">
      Wersja 1.{build}
      {sha && ` (${sha})`}
      {date && ` · wydana ${date}`}
    </footer>
  );
}
