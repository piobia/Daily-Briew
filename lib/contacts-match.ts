/** Kontakt do podpowiedzi (adres i nazwa z poczty i kalendarza). Wspólne dla serwera i przeglądarki. */
export type Contact = { email: string; name: string };

/** Dopasowanie do wpisywanego tekstu: początek adresu, nazwy albo słowa w nazwie (bez polskich znaków). */
export function matchContacts(list: Contact[], q: string, max = 6): Contact[] {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/ł/g, "l");
  const n = norm(q.trim());
  if (n.length < 1) return [];
  return list.filter((c) => norm(c.email).startsWith(n) || norm(c.name).split(/\s+/).some((w) => w.startsWith(n)) || norm(c.name).startsWith(n) || norm(c.email).split("@")[0].split(/[._-]/).some((w) => w.startsWith(n))).slice(0, max);
}
