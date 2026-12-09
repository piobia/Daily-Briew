import { SCRIPT_SECTIONS, type Script, type ScriptSection } from "../brief/types";
import { MAX_CHARS } from "./speechify";

/** Dzieli skrypt na fragmenty do syntezy: po sekcjach, długie sekcje po zdaniach. */
export function scriptChunks(script: Script, max = MAX_CHARS): { section: ScriptSection; text: string }[] {
  const out: { section: ScriptSection; text: string }[] = [];
  for (const section of SCRIPT_SECTIONS) {
    const text = (script[section] ?? "").replace(/\s+/g, " ").trim();
    if (!text) continue;
    for (const piece of splitText(text, max)) out.push({ section, text: piece });
  }
  return out;
}

export function splitText(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const sentences = text.split(/(?<=[.!?…])\s+/);
  const out: string[] = [];
  let cur = "";
  for (let s of sentences) {
    // Zdanie dłuższe niż limit tniemy po spacjach.
    while (s.length > max) {
      const cut = s.lastIndexOf(" ", max) > 0 ? s.lastIndexOf(" ", max) : max;
      if (cur) {
        out.push(cur);
        cur = "";
      }
      out.push(s.slice(0, cut).trim());
      s = s.slice(cut).trim();
    }
    if (!s) continue;
    if (cur && cur.length + 1 + s.length > max) {
      out.push(cur);
      cur = s;
    } else {
      cur = cur ? `${cur} ${s}` : s;
    }
  }
  if (cur) out.push(cur);
  return out;
}
