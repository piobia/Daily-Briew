"use client";

export type TopicCard = {
  title: string;
  image: { url: string; alt: string; page: string } | null;
  sources: { title: string; url: string }[];
};

/** Karta „brief o temacie”: zdjęcie z Wikipedii i źródła; streszczenie czyta asystent (tekst pod kartą). */
export function TopicView({ topic, drive = false }: { topic: TopicCard; drive?: boolean }) {
  return (
    <article className="mt-3 overflow-hidden rounded-2xl border border-slate-200 bg-white/90 shadow-sm dark:border-slate-700 dark:bg-slate-900/90" aria-label={`Temat: ${topic.title}`}>
      {topic.image && (
        <a href={topic.image.page} target="_blank" rel="noopener noreferrer">
          {/* Zwykły <img>: zdjęcie z Wikimedia, bez optymalizacji Next (inna domena). */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={topic.image.url} alt={topic.image.alt} referrerPolicy="no-referrer" className={`w-full object-cover ${drive ? "max-h-72" : "max-h-56"}`} />
        </a>
      )}
      <div className="p-4">
        <h3 className={`font-semibold ${drive ? "text-2xl" : "text-lg"}`}>{topic.title}</h3>
        {topic.sources.length > 0 && (
          <ul className="mt-2 space-y-1 text-sm">
            {topic.sources.map((s) => (
              <li key={s.url} className="truncate">
                <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-indigo-700 underline dark:text-indigo-300">
                  {s.title}
                </a>
              </li>
            ))}
          </ul>
        )}
        {topic.image && <p className="mt-2 text-xs text-slate-500">Zdjęcie: Wikipedia</p>}
      </div>
    </article>
  );
}
