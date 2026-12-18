/**
 * Logger z listą dozwolonych pól. Nigdy nie loguje treści maili, tematów,
 * adresów, transkrypcji ani tokenów: pola spoza listy są po prostu odrzucane.
 * Format JSON rozumiany przez Cloud Logging (pole `severity`).
 */
type Severity = "DEBUG" | "INFO" | "WARNING" | "ERROR";

const ALLOWED_FIELDS = new Set([
  "route",
  "method",
  "status",
  "durationMs",
  "stage",
  "reason",
  "count",
  "runId",
  "briefId",
  "slotId",
  "errorName",
  "errorCode",
  "chars",
  // Pomiar opóźnień asystenta (same liczby i nazwa modelu).
  "prepMs",
  "modelMs",
  "toolsMs",
  "saveMs",
  "model",
  "cold",
  // Wejście z pominięciem domeny (etap 1): ścieżka, prefiks adresu proxy, czy był X-Forwarded-Host.
  "path",
  "hop",
  "xfh",
]);

export type LogFields = Record<string, string | number | boolean | undefined>;

export function sanitize(fields: LogFields = {}): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (!ALLOWED_FIELDS.has(k) || v === undefined) continue;
    if (typeof v === "string") {
      // Krótkie, bezpieczne wartości: bez @ (adresy) i bez długich ciągów (tokeny).
      if (v.includes("@") || v.length > 80) continue;
    }
    out[k] = v;
  }
  return out;
}

export function errorFields(err: unknown): LogFields {
  if (err && typeof err === "object") {
    const e = err as { name?: unknown; code?: unknown };
    return {
      errorName: typeof e.name === "string" ? e.name : "Error",
      errorCode: typeof e.code === "string" || typeof e.code === "number" ? String(e.code) : undefined,
    };
  }
  return { errorName: "Unknown" };
}

export type LogSink = (line: string) => void;
let sink: LogSink = (line) => process.stdout.write(line + "\n");
export function setLogSinkForTests(s: LogSink) {
  sink = s;
}

export function log(severity: Severity, event: string, fields?: LogFields) {
  // `event` to stała nazwa z kodu, nigdy dane użytkownika.
  sink(JSON.stringify({ severity, message: event, ...sanitize(fields) }));
}
