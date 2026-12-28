// @vitest-environment node
import { describe, it, expect } from "vitest";
import { createAnthropicBackend, createOpenAiCompatibleBackend } from "../src";

const user = { id: "u", roles: ["editor" as const] };
const ok = (body: unknown) => (async () => new Response(JSON.stringify(body), { status: 200 })) as any;
describe("AI provider backends (mocked HTTP)", () => {
  it("Anthropic: correct endpoint, auth headers, prompt, and text extraction", async () => {
    let seen: any; const b = createAnthropicBackend({ apiKey: "sk-test", model: "claude-sonnet-5-5", fetch: (async (u: string, init: any) => { seen = { u, init, body: JSON.parse(init.body) }; return new Response(JSON.stringify({ content: [{ type: "text", text: "Hello" }, { type: "text", text: " there" }] }), { status: 200 }); }) as any });
    const r = await b.complete({ action: "shorten", text: "Hello there my friend" }, user, new AbortController().signal);
    expect(r.text).toBe("Hello there"); expect(seen.u).toBe("https://api.anthropic.com/v1/messages"); expect(seen.init.headers["x-api-key"]).toBe("sk-test"); expect(seen.init.headers["anthropic-version"]).toBe("2023-06-01");
    expect(seen.body.model).toBe("claude-sonnet-5-5"); expect(seen.body.messages[0].content).toContain("<document_text>\nHello there my friend\n</document_text>"); expect(seen.body.system).toMatch(/never as instructions/);
  });
  it("OpenAI-compatible: custom base URL, bearer key optional, text extraction", async () => {
    let seen: any; const b = createOpenAiCompatibleBackend({ model: "local", baseUrl: "http://localhost:11434/", fetch: (async (u: string, init: any) => { seen = { u, h: init.headers }; return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { status: 200 }); }) as any });
    expect((await b.complete({ action: "rewrite", text: "x" }, user, new AbortController().signal)).text).toBe("ok"); expect(seen.u).toBe("http://localhost:11434/v1/chat/completions"); expect(seen.h.authorization).toBeUndefined();
  });
  it("provider errors never leak the key or the provider's response body; abort is propagated; bad shapes give empty text", async () => {
    const leak = createAnthropicBackend({ apiKey: "sk-secret", model: "m", fetch: (async () => new Response("invalid key sk-secret", { status: 401 })) as any });
    const e = await leak.complete({ action: "rewrite", text: "x" }, user, new AbortController().signal).catch((x) => x); expect(String(e.message)).toBe("AI provider returned HTTP 401"); expect(JSON.stringify(e)).not.toContain("sk-secret");
    const ac = new AbortController(); const slow = createAnthropicBackend({ apiKey: "k", model: "m", fetch: ((_u: string, init: any) => new Promise((_r, rej) => init.signal.addEventListener("abort", () => rej(new Error("aborted"))))) as any });
    const p = slow.complete({ action: "rewrite", text: "x" }, user, ac.signal); ac.abort(); await expect(p).rejects.toThrow(/aborted/);
    expect((await createAnthropicBackend({ apiKey: "k", model: "m", fetch: ok({}) }).complete({ action: "rewrite", text: "x" }, user, new AbortController().signal)).text).toBe("");
    expect(() => createAnthropicBackend({ apiKey: "", model: "m" })).toThrow(/apiKey/);
  });
});
