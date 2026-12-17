import { describe, expect, it } from "vitest";
import { htmlToText, messageText } from "@/lib/google/gmail";
import { cloudTasksEnqueue, QueueUnavailableError, taskName } from "@/lib/tasks";

const b64 = (s: string) => Buffer.from(s).toString("base64url");

describe("treść maila", () => {
  it("bierze text/plain, a bez niego HTML zamieniony na tekst, i przycina", () => {
    const plain = { mimeType: "multipart/alternative", parts: [{ mimeType: "text/html", body: { data: b64("<b>x</b>") } }, { mimeType: "text/plain", body: { data: b64("Cześć,\r\nproszę o ofertę.") } }] };
    expect(messageText(plain)).toBe("Cześć,\nproszę o ofertę.");
    const html = { mimeType: "text/html", body: { data: b64("<style>p{}</style><p>Dzień&nbsp;dobry</p><script>x()</script><p>A &amp; B</p>") } };
    expect(messageText(html)).toBe("Dzień dobry\nA & B");
    expect(messageText({ mimeType: "text/plain", body: { data: b64("a".repeat(50)) } }, 10)).toBe(`${"a".repeat(10)}…`);
    expect(messageText({ mimeType: "image/png" })).toBeNull();
    expect(htmlToText("<br>x<br/>")).toBe("x");
  });
});

describe("Cloud Tasks", () => {
  const cfg = { project: "p", region: "europe-central2", queue: "brief-generate", targetOrigin: "https://brief-1.europe-central2.run.app", invokerEmail: "inv@p.iam.gserviceaccount.com" };

  function fakeAuth(fail?: number) {
    const sent: { url: string; data: { task: { name: string; httpRequest: { url: string; body: string; oidcToken: { serviceAccountEmail: string; audience: string } } } } }[] = [];
    const auth = {
      async getClient() {
        return {
          async request(opts: (typeof sent)[number]) {
            if (fail) throw Object.assign(new Error("x"), { response: { status: fail } });
            sent.push(opts);
            return {};
          },
        };
      },
    };
    return { sent, auth: auth as unknown as Parameters<typeof cloudTasksEnqueue>[1] };
  }

  it("zadanie woła /api/internal/generate z tokenem OIDC konta invoker, nazwa z klucza przebiegu", async () => {
    const f = fakeAuth();
    await cloudTasksEnqueue(cfg, f.auth)({ runId: "manual_202612091200", uid: "owner" });
    const t = f.sent[0];
    expect(t.url).toBe("https://cloudtasks.googleapis.com/v2/projects/p/locations/europe-central2/queues/brief-generate/tasks");
    expect(t.data.task.name).toMatch(/\/tasks\/owner_manual_202612091200$/);
    expect(t.data.task.httpRequest.url).toBe(`${cfg.targetOrigin}/api/internal/generate`);
    expect(t.data.task.httpRequest.oidcToken).toEqual({ serviceAccountEmail: cfg.invokerEmail, audience: cfg.targetOrigin });
    expect(JSON.parse(Buffer.from(t.data.task.httpRequest.body, "base64").toString())).toEqual({ runId: "manual_202612091200", uid: "owner" });
  });

  it("duplikat jest w porządku, brak kolejki lub uprawnień to QueueUnavailableError", async () => {
    await expect(cloudTasksEnqueue(cfg, fakeAuth(409).auth)({ runId: "a", uid: "owner" })).resolves.toBeUndefined();
    await expect(cloudTasksEnqueue(cfg, fakeAuth(403).auth)({ runId: "a", uid: "owner" })).rejects.toBeInstanceOf(QueueUnavailableError);
    await expect(cloudTasksEnqueue(cfg, fakeAuth(500).auth)({ runId: "a", uid: "owner" })).rejects.not.toBeInstanceOf(QueueUnavailableError);
    expect(taskName("slot/x y")).toBe("slot-x-y");
  });
});
