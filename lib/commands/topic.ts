import type { Fetcher } from "../google/http";

/**
 * „Brief o temacie” z sieci: karta na ekranie (zdjęcie i źródła), a streszczenie czyta asystent.
 * Zdjęcie bierzemy tylko z Wikipedii (jeden zaufany adres, bez pobierania obcych stron),
 * źródła z wyników wyszukiwarki, a nie z tekstu modelu.
 */
export type TopicSource = { title: string; url: string };
export type TopicCard = { title: string; image: { url: string; alt: string; page: string } | null; sources: TopicSource[] };

const MAX_SOURCES = 4;
const IMAGE_HOST = "upload.wikimedia.org";

type Summary = { title?: string; thumbnail?: { source?: string }; originalimage?: { source?: string }; content_urls?: { desktop?: { page?: string } } };

/** Zdjęcie artykułu z Wikipedii (najpierw polskiej, potem angielskiej) albo null. */
export async function wikiImage(fetcher: Fetcher, page: string): Promise<TopicCard["image"]> {
  const slug = encodeURIComponent(page.trim().replace(/\s+/g, "_"));
  if (!slug) return null;
  for (const lang of ["pl", "en"]) {
    try {
      const res = await fetcher(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${slug}?redirect=true`, {
        headers: { Accept: "application/json", "Api-User-Agent": "DailyBrief/1.0" },
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) continue;
      const s = (await res.json()) as Summary;
      const src = s.thumbnail?.source ?? s.originalimage?.source;
      if (!src) continue;
      const u = new URL(src);
      if (u.protocol !== "https:" || u.hostname !== IMAGE_HOST) continue;
      const pageUrl = s.content_urls?.desktop?.page ?? `https://${lang}.wikipedia.org/wiki/${slug}`;
      return { url: u.toString(), alt: s.title ?? page, page: pageUrl };
    } catch {
      // brak sieci, przekroczony czas: karta bez zdjęcia
    }
  }
  return null;
}

/** Źródła z bloków web_search_tool_result (tylko https, bez powtórzeń domen). */
export function searchSources(blocks: unknown[]): TopicSource[] {
  const out: TopicSource[] = [];
  const hosts = new Set<string>();
  for (const b of blocks) {
    const block = b as { type?: string; content?: unknown };
    if (block.type !== "web_search_tool_result" || !Array.isArray(block.content)) continue;
    for (const r of block.content as { type?: string; url?: string; title?: string }[]) {
      if (r.type !== "web_search_result" || !r.url) continue;
      let u: URL;
      try {
        u = new URL(r.url);
      } catch {
        continue;
      }
      if (u.protocol !== "https:" || hosts.has(u.hostname)) continue;
      hosts.add(u.hostname);
      out.push({ title: (r.title ?? u.hostname).slice(0, 140), url: u.toString() });
      if (out.length >= MAX_SOURCES) return out;
    }
  }
  return out;
}
