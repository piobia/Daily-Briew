import { GoogleAuth } from "google-auth-library";

/** Kolejka nie istnieje albo brak do niej uprawnień: generujemy wtedy w samym żądaniu. */
export class QueueUnavailableError extends Error {
  constructor(readonly status: number) {
    super("queue-unavailable");
    this.name = "QueueUnavailableError";
  }
}

/** uid: właściciel przebiegu (przebiegi leżą w danych użytkownika). */
export type Enqueue = (p: { runId: string; uid: string }) => Promise<void>;

export type TasksConfig = {
  project: string;
  region: string;
  queue: string;
  /** Adres run.app usługi: cel zadania i audience tokenu OIDC. */
  targetOrigin: string;
  invokerEmail: string;
};

/** Nazwa zadania z użytkownika i klucza przebiegu: kolejka sama odrzuci duplikat. */
export function taskName(runId: string, uid?: string): string {
  return (uid ? `${uid}_${runId}` : runId).replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 400);
}

/**
 * Dodaje zadanie do Cloud Tasks przez REST. Zadanie woła /api/internal/generate
 * bezpośrednio na run.app z tokenem OIDC konta brief-invoker.
 */
export function cloudTasksEnqueue(cfg: TasksConfig, auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/cloud-platform"] })): Enqueue {
  const parent = `projects/${cfg.project}/locations/${cfg.region}/queues/${cfg.queue}`;
  return async ({ runId, uid }) => {
    const client = await auth.getClient();
    const body = {
      task: {
        name: `${parent}/tasks/${taskName(runId, uid)}`,
        dispatchDeadline: "300s",
        httpRequest: {
          httpMethod: "POST",
          url: `${cfg.targetOrigin}/api/internal/generate`,
          headers: { "Content-Type": "application/json" },
          body: Buffer.from(JSON.stringify({ runId, uid })).toString("base64"),
          oidcToken: { serviceAccountEmail: cfg.invokerEmail, audience: cfg.targetOrigin },
        },
      },
    };
    try {
      await client.request({ url: `https://cloudtasks.googleapis.com/v2/${parent}/tasks`, method: "POST", data: body });
    } catch (err) {
      const status = (err as { status?: number; response?: { status?: number } }).response?.status ?? (err as { status?: number }).status ?? 0;
      if (status === 409) return; // zadanie o tej nazwie już jest
      if (status === 403 || status === 404) throw new QueueUnavailableError(status);
      throw err;
    }
  };
}
