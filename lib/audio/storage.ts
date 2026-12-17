import { log } from "../log";
import { GoogleAuth } from "google-auth-library";

/** Odczyt pliku (cały albo zakres bajtów) w kształcie gotowym do odpowiedzi HTTP. */
export type AudioRead = { status: 200 | 206 | 404 | 416; body: ReadableStream<Uint8Array> | null; headers: Record<string, string> };

export interface AudioStorage {
  /** deleteAfter: data, po której bucket sam skasuje plik (customTime + reguła cyklu życia). */
  put(name: string, data: Buffer, opts?: { deleteAfter?: Date }): Promise<void>;
  read(name: string, range: string | null): Promise<AudioRead>;
  /** Usuwa wszystkie pliki z nazwą zaczynającą się od prefix (np. „{briefId}/”), zwraca ich liczbę. */
  deletePrefix(prefix: string): Promise<number>;
}

/** Nazwa obiektu: {briefId}/{numer}.mp3 */
export const partName = (briefId: string, index: number, lang: "pl" | "en" = "pl") => `${briefId}/${lang === "en" ? "en-" : ""}${index}.mp3`;

/** Przyjmujemy tylko prosty zakres „bytes=a-b” / „bytes=a-” (tak pyta <audio>). */
export function parseRange(range: string | null, size: number): { start: number; end: number } | "invalid" | null {
  if (!range) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (!m || (!m[1] && !m[2])) return "invalid";
  let start: number;
  let end: number;
  if (!m[1]) {
    const n = Number(m[2]);
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  }
  if (start >= size || start > end) return "invalid";
  return { start, end };
}

const MP3 = { "Content-Type": "audio/mpeg", "Accept-Ranges": "bytes" };

export class MemoryAudioStorage implements AudioStorage {
  readonly files = new Map<string, Buffer>();
  readonly deleteAfter = new Map<string, Date>();
  async put(name: string, data: Buffer, opts?: { deleteAfter?: Date }) {
    this.files.set(name, Buffer.from(data));
    if (opts?.deleteAfter) this.deleteAfter.set(name, opts.deleteAfter);
  }
  async deletePrefix(prefix: string) {
    let n = 0;
    for (const k of [...this.files.keys()]) {
      if (k.startsWith(prefix)) {
        this.files.delete(k);
        n++;
      }
    }
    return n;
  }
  async read(name: string, range: string | null): Promise<AudioRead> {
    const f = this.files.get(name);
    if (!f) return { status: 404, body: null, headers: {} };
    const r = parseRange(range, f.length);
    if (r === "invalid") return { status: 416, body: null, headers: { "Content-Range": `bytes */${f.length}` } };
    const slice = r ? f.subarray(r.start, r.end + 1) : f;
    const body = new Blob([new Uint8Array(slice)]).stream();
    const headers: Record<string, string> = { ...MP3, "Content-Length": String(slice.length) };
    if (r) headers["Content-Range"] = `bytes ${r.start}-${r.end}/${f.length}`;
    return { status: r ? 206 : 200, body, headers };
  }
}

/** Cloud Storage przez REST (konto usługi Cloud Run ma objectAdmin na bucket nagrań). */
export class GcsAudioStorage implements AudioStorage {
  constructor(
    private bucket: string,
    private auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/devstorage.read_write"] }),
  ) {}

  private async token() {
    const t = await this.auth.getAccessToken();
    if (!t) throw new Error("no-access-token");
    return t;
  }

  async put(name: string, data: Buffer, opts?: { deleteAfter?: Date }) {
    const url = `https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(this.bucket)}/o?uploadType=media&name=${encodeURIComponent(name)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${await this.token()}`, "Content-Type": "audio/mpeg" },
      body: new Uint8Array(data),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`gcs-upload-${res.status}`);
    if (opts?.deleteAfter) {
      // customTime: reguła bucketu „0 dni od customTime” kasuje plik razem z briefem (Terraform, data.tf).
      const meta = await fetch(`https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(this.bucket)}/o/${encodeURIComponent(name)}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${await this.token()}`, "Content-Type": "application/json" },
        body: JSON.stringify({ customTime: opts.deleteAfter.toISOString() }),
        signal: AbortSignal.timeout(30_000),
      });
      // Nagranie i tak jest gotowe; bez customTime usunie je stara reguła wieku (30 dni).
      if (!meta.ok) log("WARNING", "audio.custom-time-failed", { status: meta.status });
    }
  }

  async read(name: string, range: string | null): Promise<AudioRead> {
    const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(this.bucket)}/o/${encodeURIComponent(name)}?alt=media`;
    const headers: Record<string, string> = { Authorization: `Bearer ${await this.token()}` };
    if (range && /^bytes=\d*-\d*$/.test(range.trim())) headers.Range = range.trim();
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
    if (res.status === 404) return { status: 404, body: null, headers: {} };
    if (res.status === 416) return { status: 416, body: null, headers: { "Content-Range": res.headers.get("content-range") ?? "bytes */0" } };
    if (res.status !== 200 && res.status !== 206) throw new Error(`gcs-read-${res.status}`);
    const out: Record<string, string> = { ...MP3 };
    for (const h of ["content-length", "content-range"]) {
      const v = res.headers.get(h);
      if (v) out[h === "content-length" ? "Content-Length" : "Content-Range"] = v;
    }
    return { status: res.status as 200 | 206, body: res.body, headers: out };
  }

  async deletePrefix(prefix: string) {
    const base = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(this.bucket)}/o`;
    const auth = { Authorization: `Bearer ${await this.token()}` };
    let deleted = 0;
    let pageToken = "";
    for (let page = 0; page < 50; page++) {
      const q = new URLSearchParams({ fields: "items(name),nextPageToken", maxResults: "1000" });
      if (prefix) q.set("prefix", prefix);
      if (pageToken) q.set("pageToken", pageToken);
      const res = await fetch(`${base}?${q}`, { headers: auth, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`gcs-list-${res.status}`);
      const j = (await res.json()) as { items?: { name: string }[]; nextPageToken?: string };
      for (const it of j.items ?? []) {
        const d = await fetch(`${base}/${encodeURIComponent(it.name)}`, { method: "DELETE", headers: auth, signal: AbortSignal.timeout(30_000) });
        if (d.ok || d.status === 404) deleted++;
        else throw new Error(`gcs-delete-${d.status}`);
      }
      if (!j.nextPageToken) break;
      pageToken = j.nextPageToken;
    }
    return deleted;
  }
}
