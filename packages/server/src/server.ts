import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";
import Busboy from "busboy";
import { schema, SCHEMA_VERSION } from "@dev-usma-07/schema";
import { Room, type RoomConnection, type RoomBus } from "@dev-usma-07/collab";
import { ConflictError, createMemoryStorage, ID_RE, type Storage } from "./stores";
import { sniff, DEFAULT_ALLOWED_MIME } from "./sniff";
import { createChromiumPdfRenderer, type PdfRenderer, type PdfOptions } from "./pdf";

export type Principal = { id: string; name?: string; roles: ("viewer" | "editor" | "admin")[] };
export type AuthContext = { method: string; url: string; headers: IncomingMessage["headers"]; token: string | null; ip: string };
export type Action = "read" | "write";
export type MailMessage = { to: string[]; subject: string; html: string; text?: string };

export type ServerOptions = {
  /** Required. Return the caller or null (-> 401). The reference server never serves anonymous requests unless `insecureAllowAnonymous` is set. */
  authorize?: (ctx: AuthContext) => Principal | null | Promise<Principal | null>;
  /** Development only. Every request is treated as an editor named "anonymous". */
  insecureAllowAnonymous?: boolean;
  /** Per-resource access control on top of roles (e.g. check the document's owner). Default: viewers read, editors write. */
  canAccess?: (p: Principal, resource: { type: "document" | "asset" | "room"; id: string }, action: Action) => boolean | Promise<boolean>;
  storage?: Storage;
  /** Origins allowed to call the API from a browser and to open WebSockets. Empty = same-origin only (no CORS headers). */
  allowedOrigins?: string[];
  maxJsonBytes?: number; maxUploadBytes?: number; allowedMime?: Set<string>;
  pdf?: PdfRenderer | false;
  /** Rate limit per client IP per minute (API / uploads). */
  rateLimit?: { api?: number; uploads?: number };
  /** Host-supplied mail transport for POST /api/email/test. Not configured = 501. */
  mailer?: { send(msg: MailMessage, by: Principal): Promise<void> };
  /** Host-supplied AI backend for POST /api/ai/complete (holds the provider key; the browser never sees it). Not configured = 501. Nothing is sent anywhere unless the host wires this. */
  ai?: { complete(req: { action: string; text: string; instruction?: string; language?: string; context?: { before: string; after: string } }, by: Principal, signal: AbortSignal): Promise<{ text?: string; html?: string }>; maxInputChars?: number; timeoutMs?: number };
  collab?: { saveDebounceMs?: number; maxDocBytes?: number; idleCloseMs?: number; /** Run several server processes behind a load balancer: supply a RoomBus (e.g. over Redis) and rooms replicate between them. */ bus?: RoomBus; nodeId?: string } | false;
  trustProxy?: boolean;
};

class HttpError extends Error { constructor(public status: number, public code: string, message: string, public extra?: object) { super(message); } }
const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;

export type RunningServer = { url: string; port: number; storage: Storage; close(): Promise<void>; rooms: Map<string, Room> };

export async function startServer(o: ServerOptions & { port?: number; host?: string } = {}): Promise<RunningServer> {
  if (!o.authorize && !o.insecureAllowAnonymous) throw new Error("startServer: provide `authorize` (or set insecureAllowAnonymous for local development only)");
  const storage = o.storage ?? createMemoryStorage();
  const maxJson = o.maxJsonBytes ?? 10 * 1024 * 1024, maxUpload = o.maxUploadBytes ?? 25 * 1024 * 1024;
  const allowedMime = o.allowedMime ?? DEFAULT_ALLOWED_MIME;
  const origins = new Set(o.allowedOrigins ?? []);
  const pdf = o.pdf === false ? null : o.pdf ?? createChromiumPdfRenderer();
  const rooms = new Map<string, Room>(); const roomTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const clientIp = (req: IncomingMessage) => (o.trustProxy ? String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim() : "") || req.socket.remoteAddress || "?";
  // fixed-window rate limiter
  const buckets = new Map<string, { n: number; t: number }>();
  const limited = (key: string, max: number) => { const now = Date.now(); const b = buckets.get(key); if (!b || now - b.t > 60_000) { buckets.set(key, { n: 1, t: now }); return false; } return ++b.n > max; };
  const sweep = setInterval(() => { const now = Date.now(); for (const [k, b] of buckets) if (now - b.t > 60_000) buckets.delete(k); }, 60_000); sweep.unref();

  const bearer = (h: string | undefined) => (h && /^Bearer\s+(.+)$/i.exec(h)?.[1]) || null;
  const authenticate = async (ctx: AuthContext): Promise<Principal | null> => {
    if (o.authorize) { try { return await o.authorize(ctx); } catch { return null; } }
    return { id: "anonymous", name: "anonymous", roles: ["editor"] };
  };
  const can = async (p: Principal, res: { type: "document" | "asset" | "room"; id: string }, action: Action) => {
    if (o.canAccess) return !!(await o.canAccess(p, res, action));
    if (p.roles.includes("admin") || p.roles.includes("editor")) return true;
    return action === "read" && p.roles.includes("viewer");
  };
  const originAllowed = (origin: string | undefined) => !origin || origins.has(origin);

  const send = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
    const data = typeof body === "string" || body instanceof Uint8Array ? body : JSON.stringify(body);
    res.writeHead(status, { "content-type": typeof body === "string" || body instanceof Uint8Array ? "text/plain; charset=utf-8" : "application/json; charset=utf-8", "x-content-type-options": "nosniff", "cache-control": "no-store", "cross-origin-resource-policy": "same-site", ...headers });
    res.end(data);
  };
  const readBody = (req: IncomingMessage, limit: number): Promise<Buffer> => new Promise((resolve, reject) => {
    const chunks: Buffer[] = []; let n = 0, over = false;
    req.on("data", (c: Buffer) => { n += c.length; if (over) return; if (n > limit) { over = true; chunks.length = 0; reject(new HttpError(413, "TOO_LARGE", `Body exceeds ${limit} bytes`)); return; } chunks.push(c); }); // rest is discarded; the 413 response closes the connection
    req.on("end", () => { if (!over) resolve(Buffer.concat(chunks)); }); req.on("error", reject);
  });
  const readJson = async (req: IncomingMessage, limit = maxJson): Promise<any> => {
    if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) throw new HttpError(415, "UNSUPPORTED_MEDIA_TYPE", "Content-Type must be application/json");
    const b = await readBody(req, limit);
    try { return JSON.parse(b.toString("utf8")); } catch { throw new HttpError(400, "INVALID_JSON", "Body is not valid JSON"); }
  };
  const id = (v: string | undefined) => { if (!v || !ID_RE.test(v)) throw new HttpError(400, "INVALID_ID", "Identifier must match [A-Za-z0-9_-]{1,64}"); return v; };

  // ---- routes ----------------------------------------------------------------------------------------------------
  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://x"); const parts = url.pathname.split("/").filter(Boolean);
    const origin = req.headers.origin;
    const cors: Record<string, string> = {};
    if (origin) {
      if (origins.has(origin)) { cors["access-control-allow-origin"] = origin; cors["vary"] = "Origin"; cors["access-control-allow-headers"] = "authorization, content-type, if-match, x-confirm-send"; cors["access-control-allow-methods"] = "GET, PUT, POST, OPTIONS"; cors["access-control-expose-headers"] = "etag"; }
      else if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS") throw new HttpError(403, "ORIGIN_NOT_ALLOWED", "Origin is not allowed");
    }
    const reply = (status: number, body: unknown, h: Record<string, string> = {}) => send(res, status, body, { ...cors, ...h });
    if (req.method === "OPTIONS") return reply(origins.has(origin ?? "") ? 204 : 403, "");
    if (parts[0] !== "api") return reply(404, { error: { code: "NOT_FOUND", message: "Not found" } });
    if (parts[1] === "health") return reply(200, { ok: true, schemaVersion: SCHEMA_VERSION });

    const ip = clientIp(req);
    const isUpload = parts[1] === "uploads";
    if (limited((isUpload ? "u:" : "a:") + ip, isUpload ? o.rateLimit?.uploads ?? 60 : o.rateLimit?.api ?? 600)) throw new HttpError(429, "RATE_LIMITED", "Too many requests", {});
    const principal = await authenticate({ method: req.method ?? "GET", url: req.url ?? "", headers: req.headers, token: bearer(req.headers.authorization), ip });
    if (!principal) return reply(401, { error: { code: "UNAUTHENTICATED", message: "Authentication required" } }, { "www-authenticate": "Bearer" });

    // documents ---------------------------------------------------------------------------------------------------
    if (parts[1] === "documents" && parts[2]) {
      const docId = id(parts[2]);
      if (parts[3] === "revisions") {
        if (!(await can(principal, { type: "document", id: docId }, "read"))) throw new HttpError(403, "FORBIDDEN", "Not allowed");
        if (req.method === "GET" && !parts[4]) return reply(200, { revisions: await storage.documents.revisions(docId) });
        if (req.method === "GET" && parts[4]) { const d = await storage.documents.revision(docId, parts[4]); if (!d) throw new HttpError(404, "NOT_FOUND", "No such revision"); return reply(200, d, { etag: `"${d.revision}"` }); }
      } else if (req.method === "GET") {
        if (!(await can(principal, { type: "document", id: docId }, "read"))) throw new HttpError(403, "FORBIDDEN", "Not allowed");
        const d = await storage.documents.get(docId); if (!d) throw new HttpError(404, "NOT_FOUND", "No such document");
        return reply(200, d, { etag: `"${d.revision}"` });
      } else if (req.method === "PUT") {
        if (!(await can(principal, { type: "document", id: docId }, "write"))) throw new HttpError(403, "FORBIDDEN", "Not allowed");
        const body = await readJson(req);
        const content = body?.content ?? body?.json;
        if (!content || typeof content !== "object") throw new HttpError(400, "INVALID_DOCUMENT", "`content` (ProseMirror JSON) is required");
        if (typeof body.schemaVersion === "number" && body.schemaVersion > SCHEMA_VERSION) throw new HttpError(422, "SCHEMA_TOO_NEW", `Document schema v${body.schemaVersion} is newer than this server (v${SCHEMA_VERSION})`);
        let node; try { node = schema.nodeFromJSON(content); node.check(); } catch { throw new HttpError(422, "INVALID_DOCUMENT", "Content does not conform to the document schema"); }
        const ifMatch = req.headers["if-match"]; const expected = ifMatch === undefined ? null : String(ifMatch).replace(/^"|"$/g, "");
        if (ifMatch === undefined && (await storage.documents.get(docId))) throw new HttpError(428, "PRECONDITION_REQUIRED", "If-Match header with the base revision is required to update an existing document");
        try {
          // The client's own `html`/`text` fields are NOT stored: the JSON is the source of truth and HTML must be rendered by trusted code.
          const saved = await storage.documents.put(docId, { schemaVersion: SCHEMA_VERSION, content: node.toJSON(), text: node.textContent.slice(0, 2_000_000), updatedBy: principal.id, metadata: typeof body.metadata === "object" && body.metadata && JSON.stringify(body.metadata).length < 64_000 ? body.metadata : {} }, expected);
          return reply(200, { revision: saved.revision, updatedAt: saved.updatedAt }, { etag: `"${saved.revision}"` });
        } catch (e) { if (e instanceof ConflictError) throw new HttpError(409, "CONFLICT", "The document changed since your base revision", { current: e.current ? { revision: e.current.revision, updatedAt: e.current.updatedAt, updatedBy: e.current.updatedBy } : null }); throw e; }
      }
    }

    // uploads -----------------------------------------------------------------------------------------------------
    if (isUpload && req.method === "POST") {
      if (!(await can(principal, { type: "asset", id: "*" }, "write"))) throw new HttpError(403, "FORBIDDEN", "Not allowed");
      const ct = req.headers["content-type"] ?? "";
      let name = "file", bytes: Buffer;
      if (/^multipart\/form-data/i.test(ct)) {
        ({ name, bytes } = await new Promise<{ name: string; bytes: Buffer }>((resolve, reject) => {
          let bb: ReturnType<typeof Busboy>;
          try { bb = Busboy({ headers: req.headers, limits: { files: 1, fileSize: maxUpload, fields: 10, fieldSize: 10_000, parts: 12 } }); } catch { return reject(new HttpError(400, "BAD_MULTIPART", "Malformed multipart body")); }
          let got: { name: string; bytes: Buffer } | null = null; let tooBig = false;
          bb.on("file", (_f, stream, info) => { const chunks: Buffer[] = []; stream.on("data", (c: Buffer) => chunks.push(c)); stream.on("limit", () => { tooBig = true; }); stream.on("end", () => { got = { name: info.filename ?? "file", bytes: Buffer.concat(chunks) }; }); });
          bb.on("error", () => reject(new HttpError(400, "BAD_MULTIPART", "Malformed multipart body")));
          bb.on("close", () => (tooBig ? reject(new HttpError(413, "TOO_LARGE", `File exceeds ${maxUpload} bytes`)) : got ? resolve(got) : reject(new HttpError(400, "NO_FILE", "No file part in the request"))));
          req.pipe(bb);
        }));
      } else { bytes = await readBody(req, maxUpload); name = decodeURIComponent(String(req.headers["x-file-name"] ?? "file")); }
      name = name.replace(/[\u0000-\u001f\\/]/g, "_").slice(0, 200) || "file";
      const kind = sniff(new Uint8Array(bytes), name);
      if (!kind || !allowedMime.has(kind.mime)) throw new HttpError(415, "TYPE_NOT_ALLOWED", "This file type is not allowed (detected from the file content, not its name)");
      const assetId = randomBytes(12).toString("base64url");
      await storage.blobs.put({ id: assetId, name, mime: kind.mime, ext: kind.ext, size: bytes.length, inlineSafe: kind.inlineSafe, createdAt: new Date().toISOString(), createdBy: principal.id }, new Uint8Array(bytes));
      return reply(201, { assetId, url: `/api/assets/${assetId}`, name, size: bytes.length, mime: kind.mime });
    }
    if (parts[1] === "assets" && parts[2] && req.method === "GET") {
      const aid = id(parts[2]);
      if (!(await can(principal, { type: "asset", id: aid }, "read"))) throw new HttpError(403, "FORBIDDEN", "Not allowed");
      const a = await storage.blobs.get(aid); if (!a) throw new HttpError(404, "NOT_FOUND", "No such asset");
      const fname = encodeURIComponent(a.meta.name);
      return reply(200, a.bytes, { "content-type": a.meta.mime, "content-disposition": `${a.meta.inlineSafe ? "inline" : "attachment"}; filename*=UTF-8''${fname}`, "content-security-policy": "default-src 'none'; sandbox", "cache-control": "private, max-age=3600" });
    }

    // PDF ---------------------------------------------------------------------------------------------------------
    if (parts[1] === "export" && parts[2] === "pdf" && req.method === "POST") {
      if (!pdf) throw new HttpError(501, "NOT_CONFIGURED", "PDF export is disabled on this server");
      const body = await readJson(req, 5 * 1024 * 1024);
      if (typeof body?.html !== "string" || !body.html.length) throw new HttpError(400, "INVALID_BODY", "`html` is required");
      const po: PdfOptions = {};
      const bo = body.options ?? {};
      if (bo.format !== undefined) { if (!["A4", "Letter", "Legal", "A3", "A5"].includes(bo.format)) throw new HttpError(400, "INVALID_BODY", "Unsupported page format"); po.format = bo.format; }
      if (bo.landscape !== undefined) po.landscape = !!bo.landscape; if (bo.printBackground !== undefined) po.printBackground = !!bo.printBackground;
      if (typeof bo.margin === "string") po.margin = bo.margin;
      let out: Uint8Array;
      try { out = await pdf.render(body.html, po); } catch { throw new HttpError(502, "RENDER_FAILED", "The document could not be rendered to PDF"); }
      return reply(200, out, { "content-type": "application/pdf", "content-disposition": 'attachment; filename="document.pdf"' });
    }

    // test email --------------------------------------------------------------------------------------------------
    if (parts[1] === "email" && parts[2] === "test" && req.method === "POST") {
      if (!o.mailer) throw new HttpError(501, "NOT_CONFIGURED", "No mail transport is configured on this server");
      if (!(principal.roles.includes("editor") || principal.roles.includes("admin"))) throw new HttpError(403, "FORBIDDEN", "Not allowed");
      if (req.headers["x-confirm-send"] !== "yes") throw new HttpError(428, "CONFIRMATION_REQUIRED", "Sending requires an explicit confirmation (x-confirm-send: yes)");
      const body = await readJson(req, 3 * 1024 * 1024);
      const to: string[] = Array.isArray(body?.to) ? body.to : [];
      if (!to.length || to.length > 10 || !to.every((a) => typeof a === "string" && EMAIL_RE.test(a) && a.length < 255)) throw new HttpError(400, "INVALID_RECIPIENTS", "1–10 valid recipient addresses are required");
      if (typeof body.subject !== "string" || body.subject.length > 200 || /[\r\n]/.test(body.subject)) throw new HttpError(400, "INVALID_SUBJECT", "Subject must be a single line of at most 200 characters");
      if (typeof body.html !== "string" || !body.html) throw new HttpError(400, "INVALID_BODY", "`html` is required");
      await o.mailer.send({ to, subject: `[TEST] ${body.subject}`, html: body.html, text: typeof body.text === "string" ? body.text : undefined }, principal);
      return reply(202, { accepted: to.length });
    }
    // AI proxy ----------------------------------------------------------------------------------------------------
    if (parts[1] === "ai" && parts[2] === "complete" && req.method === "POST") {
      if (!o.ai) throw new HttpError(501, "NOT_CONFIGURED", "No AI backend is configured on this server");
      if (!(principal.roles.includes("editor") || principal.roles.includes("admin"))) throw new HttpError(403, "FORBIDDEN", "Not allowed");
      const body = await readJson(req, 256 * 1024); const max = o.ai.maxInputChars ?? 8000;
      const ACTIONS = ["rewrite", "shorten", "expand", "fix-grammar", "translate", "summarize", "continue", "custom"];
      if (!body || !ACTIONS.includes(body.action)) throw new HttpError(400, "INVALID_ACTION", "Unknown action");
      if (typeof body.text !== "string" || !body.text.trim() || body.text.length > max) throw new HttpError(400, "INVALID_TEXT", `text is required and at most ${max} characters`);
      const ctxOk = body.context === undefined || (body.context && typeof body.context.before === "string" && typeof body.context.after === "string" && body.context.before.length <= max && body.context.after.length <= max);
      if (!ctxOk || [body.instruction, body.language].some((v) => v !== undefined && (typeof v !== "string" || v.length > 1000))) throw new HttpError(400, "INVALID_REQUEST", "Malformed request");
      const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), o.ai.timeoutMs ?? 60_000); req.on("close", () => ac.abort());
      try {
        const r = await o.ai.complete({ action: body.action, text: body.text, instruction: body.instruction, language: body.language, context: body.context }, principal, ac.signal);
        return reply(200, { text: typeof r?.text === "string" ? r.text : undefined, html: typeof r?.html === "string" ? r.html : undefined });
      } catch { throw new HttpError(502, "AI_FAILED", ac.signal.aborted ? "The AI provider did not answer in time" : "The AI provider failed"); } finally { clearTimeout(timer); }
    }
    throw new HttpError(404, "NOT_FOUND", "Not found");
  };

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      if (res.headersSent) { res.destroy(); return; }
      if (e instanceof HttpError) {
        const h: Record<string, string> = {}; if (e.status === 429) h["retry-after"] = "60"; if (e.status === 413) h["connection"] = "close";
        send(res, e.status, { error: { code: e.code, message: e.message, ...(e.extra ?? {}) } }, h);
      } else { console.error("[server]", e); send(res, 500, { error: { code: "INTERNAL", message: "Internal error" } }); }
    });
  });
  server.requestTimeout = 120_000; server.headersTimeout = 20_000;

  // ---- collaboration WebSocket ---------------------------------------------------------------------------------
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024, handleProtocols: (protocols) => (protocols.has("ips-collab") ? "ips-collab" : false) });
  const collabOpts = o.collab === false ? null : o.collab ?? {};
  const getRoom = (name: string) => {
    let r = rooms.get(name);
    if (!r) { r = new Room(name, { load: (n) => storage.rooms.load(n), save: (n, s) => storage.rooms.save(n, s), saveDebounceMs: collabOpts?.saveDebounceMs ?? 500, maxDocBytes: collabOpts?.maxDocBytes ?? 20 * 1024 * 1024, bus: collabOpts?.bus, nodeId: collabOpts?.nodeId }); rooms.set(name, r); }
    const t = roomTimers.get(name); if (t) { clearTimeout(t); roomTimers.delete(name); }
    return r;
  };
  const reject = (socket: import("node:stream").Duplex, status: number, text: string) => { socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); socket.destroy(); };
  server.on("upgrade", async (req, socket, head) => {
    try {
      if (!collabOpts) return reject(socket, 404, "Not Found");
      const parts = new URL(req.url ?? "/", "http://x").pathname.split("/").filter(Boolean);
      if (parts[0] !== "collab" || !parts[1]) return reject(socket, 404, "Not Found");
      if (!originAllowed(req.headers.origin)) return reject(socket, 403, "Forbidden"); // cross-site WebSocket hijacking guard
      const room = decodeURIComponent(parts[1]); if (!ID_RE.test(room)) return reject(socket, 400, "Bad Request");
      const protos = String(req.headers["sec-websocket-protocol"] ?? "").split(",").map((s) => s.trim());
      const token = protos.find((p) => p.startsWith("token."))?.slice(6) ?? null;
      const principal = await authenticate({ method: "GET", url: req.url ?? "", headers: req.headers, token, ip: clientIp(req) });
      if (!principal) return reject(socket, 401, "Unauthorized");
      if (!(await can(principal, { type: "room", id: room }, "read"))) return reject(socket, 403, "Forbidden");
      const readOnly = !(await can(principal, { type: "room", id: room }, "write"));
      wss.handleUpgrade(req, socket, head, (ws: WebSocket) => {
        const r = getRoom(room);
        const conn: RoomConnection = { send: (d) => { if (ws.readyState === 1) ws.send(d); }, close: (c, reason) => ws.close(c ?? 1000, reason?.slice(0, 120)) };
        let alive = true; ws.on("pong", () => { alive = true; });
        const hb = setInterval(() => { if (!alive) { ws.terminate(); return; } alive = false; ws.ping(); }, 30_000); hb.unref();
        void r.join(conn, { readOnly });
        ws.on("message", (data: Buffer, isBinary: boolean) => { if (!isBinary) { ws.close(1003, "binary only"); return; } r.message(conn, new Uint8Array(data)); });
        ws.on("close", () => {
          clearInterval(hb); r.leave(conn);
          if (r.connectionCount === 0) roomTimers.set(room, setTimeout(() => { roomTimers.delete(room); if (r.connectionCount === 0) { rooms.delete(room); void r.dispose(); } }, collabOpts.idleCloseMs ?? 30_000));
        });
        ws.on("error", () => ws.terminate());
      });
    } catch { try { reject(socket, 500, "Internal Server Error"); } catch { /* socket gone */ } }
  });

  await new Promise<void>((resolve, reject2) => { server.once("error", reject2); server.listen(o.port ?? 0, o.host ?? "127.0.0.1", () => resolve()); });
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://${o.host ?? "127.0.0.1"}:${port}`, port, storage, rooms,
    async close() {
      clearInterval(sweep); for (const t of roomTimers.values()) clearTimeout(t);
      for (const c of wss.clients) c.close(1001, "server shutting down");
      await Promise.all([...rooms.values()].map((r) => r.dispose())); rooms.clear();
      await new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections?.(); });
      if (pdf) await pdf.close();
    },
  };
}
