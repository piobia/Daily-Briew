import { randomUUID } from "node:crypto";
import type { NoteRecord, Stores } from "./store/types";

/** Najwięcej notatek naraz (otwartych i odhaczonych razem). */
export const MAX_NOTES = 500;
export const MAX_NOTE_CHARS = 300;
/** Najwięcej punktów w jednym „zanotuj”. */
export const MAX_NOTES_PER_ADD = 20;

export const isArchived = (n: NoteRecord) => n.archived === true;

/** Kolejność listy: najpierw do zrobienia (od najstarszej), potem odhaczone (ostatnio odhaczone na górze). */
export function sortNotes(list: NoteRecord[]): NoteRecord[] {
  list = list.filter((n) => !isArchived(n));
  const open = list.filter((n) => !n.done).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const done = list.filter((n) => n.done).sort((a, b) => (b.doneAt?.getTime() ?? 0) - (a.doneAt?.getTime() ?? 0));
  return [...open, ...done];
}

export function cleanNote(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/^[-–•*\d.)\s]+/, "")
    .trim()
    .slice(0, MAX_NOTE_CHARS);
}

export type AddResult = { added: NoteRecord[] } | { error: string };

/** Zapisuje punkty od razu (notatki nie wymagają potwierdzenia: łatwo je odhaczyć albo usunąć). */
export async function addNotes(stores: Stores, texts: string[], now: Date): Promise<AddResult> {
  const items = texts.map(cleanNote).filter(Boolean).slice(0, MAX_NOTES_PER_ADD);
  if (!items.length) return { error: "Pusta notatka." };
  // Limit liczy notatki na liście; archiwum go nie zajmuje.
  const existing = (await stores.notes.list()).filter((n) => !isArchived(n));
  if (existing.length + items.length > MAX_NOTES) return { error: `Za dużo notatek (limit ${MAX_NOTES}). Usuń odhaczone.` };
  // Kolejne milisekundy: punkty z jednego polecenia zostają w podanej kolejności.
  const added = items.map(
    (text, i): NoteRecord => ({ id: randomUUID(), text, done: false, createdAt: new Date(now.getTime() + i), updatedAt: now, doneAt: null, archived: false, archivedAt: null }),
  );
  for (const n of added) await stores.notes.put(n);
  return { added };
}

export async function setNoteDone(stores: Stores, id: string, done: boolean, now: Date): Promise<NoteRecord | null> {
  const n = await stores.notes.get(id);
  if (!n) return null;
  const patch = { done, doneAt: done ? now : null, updatedAt: now };
  await stores.notes.update(id, patch);
  return { ...n, ...patch };
}

export async function editNote(stores: Stores, id: string, text: string, now: Date): Promise<NoteRecord | null | "empty"> {
  const t = cleanNote(text);
  if (!t) return "empty";
  const n = await stores.notes.get(id);
  if (!n) return null;
  await stores.notes.update(id, { text: t, updatedAt: now });
  return { ...n, text: t, updatedAt: now };
}

export async function setNoteArchived(stores: Stores, id: string, archived: boolean, now: Date): Promise<NoteRecord | null> {
  const n = await stores.notes.get(id);
  if (!n) return null;
  const patch = { archived, archivedAt: archived ? now : null, updatedAt: now };
  await stores.notes.update(id, patch);
  return { ...n, ...patch };
}

/** „Zarchiwizuj zrobione”: wszystkie odhaczone z listy trafiają do archiwum. Zwraca ich liczbę. */
export async function archiveDone(stores: Stores, now: Date): Promise<number> {
  const done = (await stores.notes.list()).filter((n) => n.done && !isArchived(n));
  for (const n of done) await stores.notes.update(n.id, { archived: true, archivedAt: now, updatedAt: now });
  return done.length;
}

/** Archiwum: ostatnio zarchiwizowane na górze. */
export function sortArchive(list: NoteRecord[]): NoteRecord[] {
  return list.filter(isArchived).sort((a, b) => (b.archivedAt?.getTime() ?? 0) - (a.archivedAt?.getTime() ?? 0));
}

export type NoteView = { id: string; text: string; done: boolean; archived: boolean; createdAt: string };
export const noteView = (n: NoteRecord): NoteView => ({ id: n.id, text: n.text, done: n.done, archived: isArchived(n), createdAt: n.createdAt.toISOString() });
