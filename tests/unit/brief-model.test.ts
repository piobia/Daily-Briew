import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { generateWithRetry, parseModelResponse } from "@/lib/brief/model";
import { response, validBrief } from "../brief-fixtures";

describe("odpowiedź modelu", () => {
  it("poprawna odpowiedź przechodzi przez schemat", () => {
    const r = parseModelResponse(response(JSON.stringify(validBrief)));
    expect(r).toMatchObject({ ok: true, model: "claude-sonnet-5-5", usage: { inputTokens: 1200, outputTokens: 300 } });
  });

  it("niepoprawny JSON i niezgodny schemat są odrzucane", () => {
    expect(parseModelResponse(response("to nie jest JSON"))).toEqual({ ok: false, reason: "invalid-json" });
    const bad = { ...validBrief, actionRequired: [{ ref: "m1" }] };
    expect(parseModelResponse(response(JSON.stringify(bad)))).toEqual({ ok: false, reason: "schema-mismatch" });
    const badKind = { ...validBrief, proposedActions: [{ ...validBrief.proposedActions[0], kind: "send_email" }] };
    expect(parseModelResponse(response(JSON.stringify(badKind)))).toEqual({ ok: false, reason: "schema-mismatch" });
  });

  it("ucięta odpowiedź (max_tokens) i odmowa są rozpoznawane przed parsowaniem", () => {
    const full = JSON.stringify(validBrief);
    expect(parseModelResponse(response(full.slice(0, 100), "max_tokens"))).toEqual({ ok: false, reason: "truncated" });
    expect(parseModelResponse({ ...response(""), content: [], stop_reason: "refusal" })).toEqual({ ok: false, reason: "refusal" });
  });

  it("jedna ponowna próba po błędnej odpowiedzi", async () => {
    let calls = 0;
    const r = await generateWithRetry(
      async () => (++calls === 1 ? response("{") : response(JSON.stringify(validBrief))),
      { model: "m", system: "s", user: "u" },
    );
    expect(calls).toBe(2);
    expect(r.ok).toBe(true);
  });

  it("po dwóch nieudanych próbach poddaje się", async () => {
    let calls = 0;
    const r = await generateWithRetry(async () => (calls++, response("{", "max_tokens")), { model: "m", system: "s", user: "u" });
    expect(calls).toBe(2);
    expect(r).toEqual({ ok: false, reason: "truncated" });
  });

  it("zły klucz API nie jest ponawiany", async () => {
    let calls = 0;
    const r = await generateWithRetry(
      async () => {
        calls++;
        throw new Anthropic.AuthenticationError(401, { type: "error" }, "invalid x-api-key", new Headers());
      },
      { model: "m", system: "s", user: "u" },
    );
    expect(calls).toBe(1);
    expect(r).toEqual({ ok: false, reason: "api-auth" });
  });
});
