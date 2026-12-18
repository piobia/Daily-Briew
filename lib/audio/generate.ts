import type { BriefAudio, BriefRecord, Lang } from "../brief/types";
import { errorFields, log } from "../log";
import type { Stores } from "../store/types";
import { scriptChunks } from "./chunks";
import { audioSecondsFor, type Quota } from "../quota";
import { SpeechError, type Synth } from "./speechify";
import { partName, type AudioStorage } from "./storage";

export type AudioDeps = { synth: Synth; storage: AudioStorage };

/** Ile fragmentów syntetyzujemy równolegle (limity Speechify). */
const CONCURRENCY = 2;

/**
 * Nagrywa skrypt briefu: każdy fragment osobno do Cloud Storage. Błąd nagrania
 * nie psuje briefu: zostaje status „failed” i głos przeglądarki w aplikacji.
 */
export async function generateAudio(
  stores: Stores,
  deps: AudioDeps,
  briefId: string,
  voiceId: string,
  lang: Lang = "pl",
  quota: Quota | null = null,
): Promise<BriefAudio> {
  const brief = await stores.briefs.get(briefId);
  const script = lang === "en" ? brief?.en?.script : brief?.script;
  if (!brief || !script) throw new Error("no-script");
  const chunks = scriptChunks(script);
  // Angielskie nagranie siedzi w brief.en.audio, polskie w brief.audio.
  const save = (audio: BriefAudio): Partial<BriefRecord> => (lang === "en" ? { en: { ...brief.en!, audio, updatedAt: new Date() } } : { audio });
  const pending: BriefAudio = { status: "pending", voiceId, parts: [], chars: 0, error: null, updatedAt: new Date() };
  // Dzienny limit minut nagrań: bez nagrania brief zostaje czytany głosem przeglądarki.
  if (quota && !(await quota.take("audioSeconds", audioSecondsFor(chunks.reduce((n, c) => n + c.text.length, 0))))) {
    const limited: BriefAudio = { ...pending, status: "failed", error: "daily-limit" };
    await stores.briefs.update(briefId, save(limited));
    return limited;
  }
  await stores.briefs.update(briefId, save(pending));
  try {
    const results: { bytes: number; chars: number }[] = new Array(chunks.length);
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, chunks.length) }, async () => {
        while (next < chunks.length) {
          const i = next++;
          const { audio, chars } = await deps.synth(chunks[i].text, voiceId, lang);
          await deps.storage.put(partName(briefId, i, lang), audio, { deleteAfter: brief.expireAt });
          results[i] = { bytes: audio.length, chars };
        }
      }),
    );
    const ready: BriefAudio = {
      status: "ready",
      voiceId,
      parts: chunks.map((c, i) => ({ section: c.section, bytes: results[i].bytes })),
      chars: results.reduce((n, r) => n + r.chars, 0),
      error: null,
      updatedAt: new Date(),
    };
    await stores.briefs.update(briefId, save(ready));
    log("INFO", "audio.done", { briefId, count: chunks.length, chars: ready.chars });
    return ready;
  } catch (err) {
    const code = err instanceof SpeechError ? err.code : "storage";
    const failed: BriefAudio = { ...pending, status: "failed", error: code, updatedAt: new Date() };
    await stores.briefs.update(briefId, save(failed));
    log("WARNING", "audio.failed", { briefId, reason: code, ...errorFields(err) });
    return failed;
  }
}
