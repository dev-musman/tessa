// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { WebSocket } from "ws";
import { zipSync, strToU8 } from "fflate";
import { CollabProvider, Y } from "@dev-usma-07/collab";
import { startServer, createFileStorage, sniff, type RunningServer, type Principal, type MailMessage } from "../src";

const USERS: Record<string, Principal> = { ed: { id: "u-ed", name: "Ed", roles: ["editor"] }, vw: { id: "u-vw", name: "Vi", roles: ["viewer"] } };
const authorize = ({ token }: { token: string | null }) => (token ? USERS[token] ?? null : null);
const doc = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
const call = (s: RunningServer, p: string, init: RequestInit & { token?: string | null } = {}) => fetch(s.url + p, { ...init, headers: { ...(init.token === null ? {} : { authorization: `Bearer ${init.token ?? "ed"}` }), ...(init.headers as any) } });
const put = (s: RunningServer, id: string, body: unknown, h: Record<string, string> = {}, token = "ed") => call(s, `/api/documents/${id}`, { method: "PUT", token, headers: { "content-type": "application/json", ...h }, body: JSON.stringify(body) });
const upload = (s: RunningServer, bytes: Uint8Array, name: string, type = "application/octet-stream", token = "ed") => { const fd = new FormData(); fd.append("file", new Blob([bytes as BlobPart], { type }), name); return call(s, "/api/uploads", { method: "POST", body: fd, token }); };

let s: RunningServer; const mails: MailMessage[] = [];
beforeAll(async () => { s = await startServer({ authorize, pdf: false, allowedOrigins: ["http://app.example"], rateLimit: { api: 10_000 }, mailer: { send: async (m) => { mails.push(m); } } }); });
afterAll(async () => { await s.close(); });

describe("server hardening basics", () => {
  it("refuses to start without an authorize hook unless explicitly insecure", async () => { await expect(startServer({ pdf: false })).rejects.toThrow(/authorize/); });
  it("requires authentication; health is public", async () => {
    expect((await fetch(s.url + "/api/health")).status).toBe(200);
    expect((await call(s, "/api/documents/a", { token: null })).status).toBe(401);
    expect((await call(s, "/api/documents/a", { token: "bogus" })).status).toBe(401);
    const r = await call(s, "/api/documents/nope"); expect(r.status).toBe(404); expect(r.headers.get("x-content-type-options")).toBe("nosniff"); expect(r.headers.get("cache-control")).toBe("no-store");
  });
  it("applies CORS only to allowed origins and blocks cross-origin writes from others", async () => {
    const ok = await call(s, "/api/health", { headers: { origin: "http://app.example" } }); expect(ok.headers.get("access-control-allow-origin")).toBe("http://app.example");
    const bad = await call(s, "/api/health", { headers: { origin: "http://evil.example" } }); expect(bad.headers.get("access-control-allow-origin")).toBeNull();
    expect((await put(s, "x1", { content: doc("a") }, { origin: "http://evil.example" })).status).toBe(403);
    expect((await fetch(s.url + "/api/documents/x", { method: "OPTIONS", headers: { origin: "http://evil.example" } })).status).toBe(403);
    expect((await fetch(s.url + "/api/documents/x", { method: "OPTIONS", headers: { origin: "http://app.example" } })).status).toBe(204);
  });
  it("rate limits", async () => {
    const small = await startServer({ authorize, pdf: false, rateLimit: { api: 3 } });
    const codes: number[] = []; for (let i = 0; i < 5; i++) codes.push((await call(small, "/api/documents/zz")).status);
    expect(codes.slice(3)).toEqual([429, 429]); await small.close();
  });
});

describe("documents API", () => {
  it("creates, reads, updates with optimistic concurrency, lists revisions", async () => {
    const a = await put(s, "d1", { content: doc("one"), html: "<script>alert(1)</script>", text: "ignored" });
    expect(a.status).toBe(200); expect(a.headers.get("etag")).toBe('"1"');
    const g = await (await call(s, "/api/documents/d1")).json() as any;
    expect(g.revision).toBe("1"); expect(g.text).toBe("one"); expect(g.updatedBy).toBe("u-ed"); expect(JSON.stringify(g)).not.toContain("script");
    expect((await put(s, "d1", { content: doc("two") }, { "if-match": '"1"' })).status).toBe(200);
    const stale = await put(s, "d1", { content: doc("three") }, { "if-match": '"1"' });
    expect(stale.status).toBe(409); expect(((await stale.json()) as any).error.current.revision).toBe("2");
    expect((await put(s, "d1", { content: doc("four") })).status).toBe(428);
    const revs = await (await call(s, "/api/documents/d1/revisions")).json() as any; expect(revs.revisions.map((r: any) => r.revision)).toEqual(["1", "2"]);
    expect(((await (await call(s, "/api/documents/d1/revisions/1")).json()) as any).text).toBe("one");
  });
  it("validates input: schema, size, content type, ids, schema version", async () => {
    expect((await put(s, "d2", { content: { type: "doc", content: [{ type: "bogus" }] } })).status).toBe(422);
    expect((await put(s, "d2", { content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "paragraph" }] }] } })).status).toBe(422);
    expect((await put(s, "d2", { nothing: true })).status).toBe(400);
    expect((await put(s, "d2", { content: doc("x"), schemaVersion: 99 })).status).toBe(422);
    expect((await call(s, "/api/documents/d2", { method: "PUT", headers: { "content-type": "text/plain" }, body: "x" })).status).toBe(415);
    expect((await call(s, "/api/documents/d2", { method: "PUT", headers: { "content-type": "application/json" }, body: "{oops" })).status).toBe(400);
    expect((await call(s, "/api/documents/..%2F..%2Fetc", { method: "GET" })).status).toBe(400);
    const tiny = await startServer({ authorize, pdf: false, maxJsonBytes: 200 });
    expect((await put(tiny, "big", { content: doc("x".repeat(500)) })).status).toBe(413); await tiny.close();
  });
  it("enforces roles and custom access rules", async () => {
    expect((await put(s, "d3", { content: doc("v") }, {}, "vw")).status).toBe(403);
    await put(s, "d3", { content: doc("v") });
    expect((await call(s, "/api/documents/d3", { token: "vw" })).status).toBe(200);
    const acl = await startServer({ authorize, pdf: false, canAccess: (p, r) => r.type !== "document" || r.id.startsWith(p.id + "-") });
    expect((await put(acl, "u-ed-notes", { content: doc("mine") })).status).toBe(200);
    expect((await put(acl, "u-vw-notes", { content: doc("theirs") })).status).toBe(403); await acl.close();
  });
});

describe("uploads and assets", () => {
  it("accepts real images/documents by content and serves them safely", async () => {
    const r = await upload(s, PNG, "pixel.png", "image/png"); expect(r.status).toBe(201);
    const meta = await r.json() as any; expect(meta).toMatchObject({ name: "pixel.png", mime: "image/png", size: PNG.length }); expect(meta.url).toBe(`/api/assets/${meta.assetId}`);
    const back = await call(s, meta.url); expect(back.status).toBe(200);
    expect(back.headers.get("content-type")).toBe("image/png"); expect(back.headers.get("x-content-type-options")).toBe("nosniff");
    expect(back.headers.get("content-security-policy")).toContain("sandbox"); expect(back.headers.get("content-disposition")).toMatch(/^inline/);
    expect(new Uint8Array(await back.arrayBuffer())).toEqual(PNG);
    const docx = zipSync({ "[Content_Types].xml": strToU8("<x/>"), "word/document.xml": strToU8("<x/>") });
    const d = await (await upload(s, docx, "report.docx")).json() as any; expect(d.mime).toContain("wordprocessingml");
    expect((await call(s, d.url)).headers.get("content-disposition")).toMatch(/^attachment/);
  });
  it("rejects by CONTENT, whatever the name or declared type says", async () => {
    const enc = (t: string) => new TextEncoder().encode(t);
    for (const [bytes, name, type] of [
      [enc("<html><script>alert(1)</script></html>"), "pic.png", "image/png"], [enc('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'), "a.svg", "image/svg+xml"],
      [enc('<?xml version="1.0"?><svg/>'), "a.png", "image/png"], [new Uint8Array([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0]), "setup.png", "image/png"],
      [enc("#!/bin/sh\nrm -rf /"), "run.txt", "text/plain"], [new Uint8Array([1, 2, 3, 4, 5, 0, 0, 9]), "blob.bin", "application/octet-stream"], [enc("<script>x</script>"), "n.txt", "text/plain"],
    ] as [Uint8Array, string, string][]) expect([name, (await upload(s, bytes, name, type)).status]).toEqual([name, 415]);
    expect(sniff(enc("hello, plain text"), "n.txt")?.mime).toBe("text/plain");
  });
  it("enforces size, auth, roles, ids; supports raw uploads", async () => {
    const small = await startServer({ authorize, pdf: false, maxUploadBytes: 100 }); expect((await upload(small, new Uint8Array([...PNG, ...new Uint8Array(200)]), "big.png")).status).toBe(413); await small.close();
    expect((await upload(s, PNG, "p.png", "image/png", "vw")).status).toBe(403);
    expect((await call(s, "/api/uploads", { method: "POST", token: null, body: "x" })).status).toBe(401);
    expect((await call(s, "/api/assets/..%2Fsecret")).status).toBe(400); expect((await call(s, "/api/assets/missing_id")).status).toBe(404);
    expect((await call(s, "/api/uploads", { method: "POST", headers: { "content-type": "multipart/form-data; boundary=x" }, body: "garbage" })).status).toBe(400);
    const raw = await call(s, "/api/uploads", { method: "POST", headers: { "content-type": "image/png", "x-file-name": encodeURIComponent("../../evil name.png") }, body: PNG });
    expect(raw.status).toBe(201); expect(((await raw.json()) as any).name).toBe(".._.._evil name.png");
  });
});

describe("test email endpoint", () => {
  const send = (body: unknown, h: Record<string, string> = { "x-confirm-send": "yes" }, token = "ed") => call(s, "/api/email/test", { method: "POST", token, headers: { "content-type": "application/json", ...h }, body: JSON.stringify(body) });
  it("requires configuration, role, explicit confirmation and valid input", async () => {
    const none = await startServer({ authorize, pdf: false }); expect((await call(none, "/api/email/test", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status).toBe(501); await none.close();
    const ok = { to: ["a@example.com"], subject: "Hi", html: "<p>x</p>" };
    expect((await send(ok, {})).status).toBe(428); expect(mails.length).toBe(0);
    expect((await send(ok, { "x-confirm-send": "yes" }, "vw")).status).toBe(403);
    expect((await send({ ...ok, to: ["not-an-email"] })).status).toBe(400);
    expect((await send({ ...ok, to: Array.from({ length: 11 }, (_, i) => `u${i}@example.com`) })).status).toBe(400);
    expect((await send({ ...ok, subject: "Hi\r\nBcc: x@example.com" })).status).toBe(400);
    expect(mails.length).toBe(0);
    expect((await send(ok)).status).toBe(202); expect(mails).toHaveLength(1); expect(mails[0].subject).toBe("[TEST] Hi");
  });
});

// ---- real WebSocket collaboration ------------------------------------------------------------------------------------
const wsUrl = (srv: RunningServer) => srv.url.replace("http", "ws") + "/collab";
const until = async (fn: () => boolean, ms = 3000) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error("timeout waiting for condition"); await new Promise((r) => setTimeout(r, 10)); } };
const client = (srv: RunningServer, room: string, token: string | null, d = new Y.Doc()) => new CollabProvider({ url: wsUrl(srv), room, doc: d, WebSocketImpl: WebSocket as any, token: token ?? undefined, baseBackoffMs: 20 });

describe("collaboration over a real WebSocket", () => {
  it("syncs editors, enforces viewer read-only, and refuses bad credentials/origins", async () => {
    const d1 = new Y.Doc(), d2 = new Y.Doc(), d3 = new Y.Doc();
    const p1 = client(s, "room1", "ed", d1), p2 = client(s, "room1", "ed", d2), pv = client(s, "room1", "vw", d3);
    await until(() => p1.synced && p2.synced && pv.synced);
    d1.getText("t").insert(0, "hello"); await until(() => d2.getText("t").toString() === "hello" && d3.getText("t").toString() === "hello");
    d3.getText("t").insert(5, " HACK"); await new Promise((r) => setTimeout(r, 100));
    expect(d1.getText("t").toString()).toBe("hello");                   // viewer's write was dropped
    const bad = client(s, "room1", "bogus"); const closes: number[] = []; bad.on("close", (e) => closes.push(e.code)); await until(() => closes.length > 0); expect(bad.synced).toBe(false);
    const none = client(s, "room1", null); await new Promise((r) => setTimeout(r, 150)); expect(none.synced).toBe(false);
    const evil = await new Promise<number>((res) => { const w = new WebSocket(wsUrl(s) + "/room1", ["ips-collab", "token.ed"], { headers: { origin: "http://evil.example" } }); w.on("unexpected-response", (_q, r) => res(r.statusCode ?? 0)); w.on("open", () => res(101)); });
    expect(evil).toBe(403);
    const badName = await new Promise<number>((res) => { const w = new WebSocket(wsUrl(s) + "/..%2f..", ["ips-collab", "token.ed"]); w.on("unexpected-response", (_q, r) => res(r.statusCode ?? 0)); w.on("open", () => res(101)); }); expect(badName).toBe(400);
    [p1, p2, pv, bad, none].forEach((p) => p.destroy());
  });
  it("shows presence to the other clients and removes it on disconnect", async () => {
    const a = client(s, "room2", "ed"), b = client(s, "room2", "ed"); await until(() => a.synced && b.synced);
    a.awareness.setLocalStateField("user", { name: "Ann" });
    await until(() => Array.from(b.awareness.getStates().values()).some((x: any) => x.user?.name === "Ann"));
    a.destroy(); await until(() => !Array.from(b.awareness.getStates().values()).some((x: any) => x.user?.name === "Ann")); b.destroy();
  });
  it("closes connections that send text frames or garbage", async () => {
    const code = await new Promise<number>((res) => { const w = new WebSocket(wsUrl(s) + "/room3", ["ips-collab", "token.ed"]); w.on("open", () => w.send("not binary")); w.on("close", (c) => res(c)); });
    expect(code).toBe(1003);
    const code2 = await new Promise<number>((res) => { const w = new WebSocket(wsUrl(s) + "/room3", ["ips-collab", "token.ed"]); w.on("open", () => w.send(new Uint8Array([9, 9]))); w.on("close", (c) => res(c)); });
    expect(code2).toBe(1007);
  });
  it("persists rooms across a server restart (file storage)", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ips-srv-"));
    try {
      const s1 = await startServer({ authorize, pdf: false, storage: createFileStorage(dir), collab: { saveDebounceMs: 20 } });
      const d1 = new Y.Doc(); const p1 = client(s1, "persist", "ed", d1); await until(() => p1.synced);
      d1.getText("t").insert(0, "survives"); await new Promise((r) => setTimeout(r, 150)); p1.destroy();
      await put(s1, "filedoc", { content: doc("on disk") }); await s1.close();
      const s2 = await startServer({ authorize, pdf: false, storage: createFileStorage(dir) });
      const d2 = new Y.Doc(); const p2 = client(s2, "persist", "ed", d2); await until(() => p2.synced);
      expect(d2.getText("t").toString()).toBe("survives");
      expect(((await (await call(s2, "/api/documents/filedoc")).json()) as any).text).toBe("on disk");
      p2.destroy(); await s2.close();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

// ---- PDF through real headless Chromium ------------------------------------------------------------------------------
describe("PDF export (real Chromium)", () => {
  let hits = 0; let canary: http.Server; let canaryPort = 0; let pdfServer: RunningServer;
  beforeAll(async () => {
    canary = http.createServer((_q, r) => { hits++; r.end("x"); }); await new Promise<void>((r) => canary.listen(0, "127.0.0.1", () => r())); canaryPort = (canary.address() as any).port;
    pdfServer = await startServer({ authorize });
  });
  afterAll(async () => { await pdfServer.close(); canary.close(); });
  it("renders a PDF, blocks all network access and JavaScript", async () => {
    const html = `<!DOCTYPE html><html><head><title>t</title><style>h1{color:#c00}</style></head><body><h1>Hello PDF</h1><p>Second paragraph</p>
      <img src="http://127.0.0.1:${canaryPort}/track.png"><link rel="stylesheet" href="http://127.0.0.1:${canaryPort}/x.css"><iframe src="http://127.0.0.1:${canaryPort}/frame"></iframe>
      <img src="file:///C:/Windows/win.ini"><script>document.body.insertAdjacentHTML('beforeend','<p>SCRIPT RAN</p>');fetch('http://127.0.0.1:${canaryPort}/js')</script></body></html>`;
    const r = await call(pdfServer, "/api/export/pdf", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ html, options: { format: "Letter", landscape: true } }) });
    expect(r.status).toBe(200); expect(r.headers.get("content-type")).toBe("application/pdf");
    const bytes = new Uint8Array(await r.arrayBuffer()); expect(String.fromCharCode(...bytes.slice(0, 5))).toBe("%PDF-");
    expect(hits).toBe(0);
    const pdfjs: any = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const pdf = await pdfjs.getDocument({ data: bytes, useSystemFonts: true, verbosity: 0 }).promise;
    let text = ""; for (let i = 1; i <= pdf.numPages; i++) text += (await (await pdf.getPage(i)).getTextContent()).items.map((x: any) => x.str).join(" ") + "\n";
    expect(text).toContain("Hello PDF"); expect(text).toContain("Second paragraph"); expect(text).not.toContain("SCRIPT RAN");
    const page = await pdf.getPage(1); const vp = page.getViewport({ scale: 1 }); expect(vp.width).toBeGreaterThan(vp.height); // landscape Letter
  }, 90_000);
  it("validates options and body", async () => {
    const bad = (b: unknown) => call(pdfServer, "/api/export/pdf", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
    expect((await bad({})).status).toBe(400); expect((await bad({ html: "<p>x</p>", options: { format: "Tabloid" } })).status).toBe(400);
    expect((await call(pdfServer, "/api/export/pdf", { method: "POST", token: null, body: "{}" })).status).toBe(401);
    expect((await call(s, "/api/export/pdf", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status).toBe(501);
  }, 60_000);
});

describe("AI proxy endpoint", () => {
  const calls: any[] = [];
  let ai: RunningServer;
  beforeAll(async () => { ai = await startServer({ authorize, pdf: false, rateLimit: { api: 10_000 }, ai: { maxInputChars: 100, timeoutMs: 300, complete: async (r, by, signal) => { calls.push({ r, by }); if (r.text === "hang") await new Promise((_, rej) => signal.addEventListener("abort", () => rej(new Error("aborted")))); if (r.text === "boom") throw new Error("secret provider detail sk-123"); return { text: "OK:" + r.text }; } } }); });
  afterAll(async () => { await ai.close(); });
  const post = (body: unknown, token: string | null = "ed", ct = "application/json") => call(ai, "/api/ai/complete", { method: "POST", token, headers: { "content-type": ct }, body: typeof body === "string" ? body : JSON.stringify(body) });
  it("is 501 unless the host wires a backend", async () => { expect((await call(s, "/api/ai/complete", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status).toBe(501); });
  it("requires auth and an editor role", async () => { expect((await post({ action: "rewrite", text: "x" }, null)).status).toBe(401); expect((await post({ action: "rewrite", text: "x" }, "vw")).status).toBe(403); });
  it("passes only validated fields to the backend, with the principal", async () => {
    const r = await post({ action: "rewrite", text: "hello", evil: "ignored", __proto__: { x: 1 } }); expect(r.status).toBe(200); expect(await r.json()).toEqual({ text: "OK:hello" });
    expect(Object.keys(calls.at(-1).r).sort()).toEqual(["action", "context", "instruction", "language", "text"]); expect(calls.at(-1).by.id).toBe("u-ed");
  });
  it("rejects bad actions, empty/oversize text, bad types, non-JSON", async () => {
    expect((await post({ action: "hack", text: "x" })).status).toBe(400); expect((await post({ action: "rewrite", text: "   " })).status).toBe(400); expect((await post({ action: "rewrite", text: "x".repeat(101) })).status).toBe(400);
    expect((await post({ action: "rewrite", text: "x", context: { before: 1, after: "" } })).status).toBe(400); expect((await post({ action: "custom", text: "x", instruction: "y".repeat(1001) })).status).toBe(400);
    expect((await post("not json")).status).toBe(400); expect((await post("a=b", "ed", "text/plain")).status).toBe(415);
  });
  it("times out hung providers and never leaks provider error details", async () => {
    const h = await post({ action: "rewrite", text: "hang" }); expect(h.status).toBe(502); expect((await h.json()).error.code).toBe("AI_FAILED");
    const b = await post({ action: "rewrite", text: "boom" }); expect(b.status).toBe(502); expect(JSON.stringify(await b.json())).not.toMatch(/sk-123|secret/);
  });
});
