import { randomUUID } from "node:crypto";
import type { AudioStorage } from "../audio/storage";
import type { AgendaFile } from "../store/types";
import { AGENDA_TYPES as TYPES } from "./agenda-client";

export { AGENDA_ACCEPT, fileSize } from "./agenda-client";

/*
 * Plik agendy spotkania. Leży w buckecie nagrań pod agenda/{uuid} (bucket sam kasuje
 * pliki po 30 dniach). Dołączany do maila z prośbą o termin i do pobrania ze strony
 * wyboru terminu (tylko z ważnym linkiem).
 */

/** Gmail przyjmuje mail do 25 MB, a załącznik rośnie w mailu o ok. 1/3. */
export const MAX_AGENDA_BYTES = 15 * 1024 * 1024;
export const MAX_AGENDA_TEXT = 2000;

/** Bezpieczna nazwa pliku (bez ścieżek i znaków sterujących), z dozwolonym rozszerzeniem. */
export function cleanFileName(raw: string): { name: string; type: string } | null {
  const base = raw.split(/[\\/]/).pop() ?? "";
  const name = base
    .replace(/[\u0000-\u001f\u007f"<>|*?:]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(-120);
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  if (!ext || !TYPES[ext] || name.length <= ext.length + 1) return null;
  return { name, type: TYPES[ext] };
}

export const agendaPath = (id: string) => `agenda/${id}`;
export const isAgendaId = (id: string) => /^[0-9a-f-]{36}$/.test(id);

/** Sprawdza opis pliku przysłany przez przeglądarkę (po wcześniejszym przesłaniu). */
export function checkAgendaFile(f: { id: string; name: string; size: number }): AgendaFile | null {
  const c = cleanFileName(f.name);
  if (!c || !isAgendaId(f.id) || !Number.isInteger(f.size) || f.size <= 0 || f.size > MAX_AGENDA_BYTES) return null;
  return { id: f.id, name: c.name, type: c.type, size: f.size };
}

export async function storeAgendaFile(storage: AudioStorage, name: string, data: Buffer): Promise<AgendaFile | { error: string }> {
  const c = cleanFileName(name);
  if (!c) return { error: "Ten rodzaj pliku nie jest obsługiwany. Wybierz PDF, dokument, arkusz, prezentację albo obraz." };
  if (!data.length) return { error: "Plik jest pusty." };
  if (data.length > MAX_AGENDA_BYTES) return { error: "Plik jest większy niż 15 MB." };
  const id = randomUUID();
  await storage.put(agendaPath(id), data);
  return { id, name: c.name, type: c.type, size: data.length };
}

/** Zawartość pliku albo null, gdy już go nie ma (np. po 30 dniach). */
export async function readAgendaFile(storage: AudioStorage, f: AgendaFile): Promise<Buffer | null> {
  const r = await storage.read(agendaPath(f.id), null);
  if (r.status !== 200 || !r.body) return null;
  return Buffer.from(await new Response(r.body).arrayBuffer());
}
