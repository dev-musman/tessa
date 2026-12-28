import { buildPrompt, type AiRequest } from "@dev-usma-07/ai";
import type { Principal } from "./server";

type Complete = (req: AiRequest, by: Principal, signal: AbortSignal) => Promise<{ text: string }>;
export type AiBackend = { complete: Complete; maxInputChars?: number; timeoutMs?: number };
type Common = { apiKey: string; model: string; baseUrl?: string; maxTokens?: number; fetch?: typeof fetch; maxInputChars?: number; timeoutMs?: number };

class ProviderError extends Error { constructor(public status: number) { super(`AI provider returned HTTP ${status}`); this.name = "ProviderError"; } }
async function post(f: typeof fetch, url: string, headers: Record<string, string>, body: unknown, signal: AbortSignal) {
  const r = await f(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal });
  if (!r.ok) { await r.text().catch(() => ""); throw new ProviderError(r.status); }   // the body is never echoed: it can contain request details
  return (await r.json()) as any;
}

/** Anthropic Messages API. The key stays on the server (this runs in your backend, behind POST /api/ai/complete). Verified against a mocked HTTP layer, not against the live API. */
export function createAnthropicBackend(o: Common): AiBackend {
  if (!o.apiKey) throw new Error("createAnthropicBackend: apiKey is required"); const f = o.fetch ?? fetch; const base = (o.baseUrl ?? "https://api.anthropic.com").replace(/\/+$/, "");
  return { maxInputChars: o.maxInputChars, timeoutMs: o.timeoutMs, async complete(req, _by, signal) {
    const { system, user } = buildPrompt(req);
    const j = await post(f, `${base}/v1/messages`, { "x-api-key": o.apiKey, "anthropic-version": "2023-06-01" }, { model: o.model, max_tokens: o.maxTokens ?? 2048, system, messages: [{ role: "user", content: user }] }, signal);
    const text = (j.content ?? []).filter((c: any) => c?.type === "text").map((c: any) => String(c.text ?? "")).join(""); return { text };
  } };
}

/** Any OpenAI-compatible chat-completions endpoint (OpenAI, Azure-style gateways, vLLM, Ollama, LM Studio …). */
export function createOpenAiCompatibleBackend(o: Omit<Common, "apiKey"> & { apiKey?: string }): AiBackend {
  const f = o.fetch ?? fetch; const base = (o.baseUrl ?? "https://api.openai.com").replace(/\/+$/, "");
  return { maxInputChars: o.maxInputChars, timeoutMs: o.timeoutMs, async complete(req, _by, signal) {
    const { system, user } = buildPrompt(req);
    const j = await post(f, `${base}/v1/chat/completions`, o.apiKey ? { authorization: `Bearer ${o.apiKey}` } : {}, { model: o.model, max_tokens: o.maxTokens ?? 2048, messages: [{ role: "system", content: system }, { role: "user", content: user }] }, signal);
    return { text: String(j.choices?.[0]?.message?.content ?? "") };
  } };
}
