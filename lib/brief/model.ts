import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { modelBriefSchema, type ModelBrief } from "./schema";

/** Minimalny kształt odpowiedzi, którego potrzebujemy (łatwy do podstawienia w testach). */
export type ModelResponse = {
  model: string;
  stop_reason: string | null;
  content: { type: string; text?: string }[];
  usage: { input_tokens: number; output_tokens: number };
};

export type ModelCall = (req: { model: string; system: string; user: string }) => Promise<ModelResponse>;

export type ModelResult =
  | { ok: true; brief: ModelBrief; model: string; usage: { inputTokens: number; outputTokens: number } }
  | { ok: false; reason: string };

const outputFormat = betaZodOutputFormat(modelBriefSchema);

/**
 * Wywołanie Claude bez narzędzi, ze structured output. Włączony jest serwerowy
 * fallback („default”): gdy model odmówi z powodów zasad, API samo spróbuje
 * zalecanego modelu zastępczego.
 */
export function anthropicModelCall(apiKey: string): ModelCall {
  const client = new Anthropic({ apiKey, maxRetries: 2, timeout: 120_000 });
  return async ({ model, system, user }) => {
    const res = await client.beta.messages.create({
      model,
      max_tokens: 8000,
      system,
      messages: [{ role: "user", content: user }],
      output_config: { format: outputFormat },
      fallbacks: "default",
      betas: ["server-side-fallback-2026-07-01"],
    });
    return res as unknown as ModelResponse;
  };
}

/** Sprawdza jedną odpowiedź: powód zatrzymania, JSON i schemat. */
export function parseModelResponse(res: ModelResponse): ModelResult {
  if (res.stop_reason === "refusal") return { ok: false, reason: "refusal" };
  if (res.stop_reason === "max_tokens") return { ok: false, reason: "truncated" };
  const text = res.content
    .filter((b) => b.type === "text")
    .map((b) => b.text ?? "")
    .join("");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, reason: "invalid-json" };
  }
  const parsed = modelBriefSchema.safeParse(json);
  if (!parsed.success) return { ok: false, reason: "schema-mismatch" };
  return {
    ok: true,
    brief: parsed.data,
    model: res.model,
    usage: { inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens },
  };
}

function errorReason(err: unknown): { reason: string; retry: boolean } {
  if (err instanceof Anthropic.AuthenticationError) return { reason: "api-auth", retry: false };
  if (err instanceof Anthropic.PermissionDeniedError) return { reason: "api-permission", retry: false };
  if (err instanceof Anthropic.BadRequestError) return { reason: "api-bad-request", retry: false };
  if (err instanceof Anthropic.RateLimitError) return { reason: "api-rate-limit", retry: true };
  if (err instanceof Anthropic.APIConnectionTimeoutError) return { reason: "api-timeout", retry: true };
  if (err instanceof Anthropic.APIError) return { reason: `api-${err.status ?? "error"}`, retry: true };
  return { reason: "api-error", retry: true };
}

/** Jedna ponowna próba przy błędzie; potem wynik ok: false, a kod składa brief awaryjny. */
export async function generateWithRetry(call: ModelCall, req: { model: string; system: string; user: string }): Promise<ModelResult> {
  let last: ModelResult = { ok: false, reason: "not-called" };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      last = parseModelResponse(await call(req));
      if (last.ok || last.reason === "refusal") return last;
    } catch (err) {
      const e = errorReason(err);
      last = { ok: false, reason: e.reason };
      if (!e.retry) return last;
    }
  }
  return last;
}
