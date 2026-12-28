import { createHash, createHmac } from "node:crypto";
import { ConflictError, ID_RE, type BlobMeta, type Storage, type StoredDoc } from "./stores";

const sha256 = (d: string | Uint8Array) => createHash("sha256").update(d).digest("hex");
const hmac = (k: string | Buffer, d: string) => createHmac("sha256", k).update(d).digest();
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());

/** AWS Signature Version 4 for a single request. Exported so it can be checked against AWS's published test vectors. */
export function signV4(o: { method: string; host: string; path: string; query?: Record<string, string>; headers?: Record<string, string>; payloadHash: string; region: string; service?: string; accessKeyId: string; secretAccessKey: string; sessionToken?: string; date?: Date }): Record<string, string> {
  const d = (o.date ?? new Date()).toISOString().replace(/[:-]|\.\d{3}/g, ""); const day = d.slice(0, 8); const service = o.service ?? "s3";
  const headers: Record<string, string> = { ...Object.fromEntries(Object.entries(o.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v.trim()])), host: o.host, "x-amz-content-sha256": o.payloadHash, "x-amz-date": d };
  if (o.sessionToken) headers["x-amz-security-token"] = o.sessionToken;
  const names = Object.keys(headers).sort(); const canonHeaders = names.map((n) => `${n}:${headers[n]}\n`).join(""); const signed = names.join(";");
  const canonQuery = Object.entries(o.query ?? {}).map(([k, v]) => [enc(k), enc(v)]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("&");
  const canonical = [o.method, o.path.split("/").map((s) => enc(decodeURIComponent(s))).join("/"), canonQuery, canonHeaders, signed, o.payloadHash].join("\n");
  const scope = `${day}/${o.region}/${service}/aws4_request`; const sts = ["AWS4-HMAC-SHA256", d, scope, sha256(canonical)].join("\n");
  const key = hmac(hmac(hmac(hmac("AWS4" + o.secretAccessKey, day), o.region), service), "aws4_request");
  return { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${o.accessKeyId}/${scope},SignedHeaders=${signed},Signature=${createHmac("sha256", key).update(sts).digest("hex")}` };
}

export type S3Options = { endpoint: string; bucket: string; region?: string; accessKeyId: string; secretAccessKey: string; sessionToken?: string; prefix?: string; fetch?: typeof fetch; /** Path-style addressing (bucket in the path): required for MinIO and most S3-compatible servers. Default true. */ pathStyle?: boolean };

/**
 * Storage on any S3-compatible object store (AWS S3, MinIO, R2, …), no SDK. Documents are immutable revision objects; optimistic concurrency uses `If-None-Match: *` on the new
 * revision key (a concurrent writer gets 412 → ConflictError). Revisions are not pruned (use a bucket lifecycle rule). Verified against an in-process fake S3 server and AWS's signing
 * test vector; NOT yet run against a real S3/MinIO endpoint.
 */
export function createS3Storage(o: S3Options): Storage {
  const f = o.fetch ?? fetch; const region = o.region ?? "us-east-1"; const base = new URL(o.endpoint); const pathStyle = o.pathStyle !== false; const prefix = (o.prefix ?? "").replace(/^\/+|\/+$/g, "");
  const safe = (id: string) => { if (!ID_RE.test(id)) throw new Error("invalid id"); return id; };
  const key = (...p: string[]) => [prefix, ...p].filter(Boolean).join("/");
  async function call(method: string, objKey: string, opts: { body?: Uint8Array | string; query?: Record<string, string>; headers?: Record<string, string> } = {}) {
    const host = pathStyle ? base.host : `${o.bucket}.${base.host}`; const path = (pathStyle ? `/${o.bucket}/` : "/") + objKey; const body = opts.body === undefined ? undefined : typeof opts.body === "string" ? new TextEncoder().encode(opts.body) : opts.body;
    const headers = signV4({ method, host, path, query: opts.query, headers: opts.headers, payloadHash: sha256(body ?? ""), region, accessKeyId: o.accessKeyId, secretAccessKey: o.secretAccessKey, sessionToken: o.sessionToken });
    delete headers.host; const qs = opts.query ? "?" + Object.entries(opts.query).map(([k, v]) => `${enc(k)}=${enc(v)}`).join("&") : "";
    return f(`${base.protocol}//${host}${path.split("/").map(enc).join("/")}${qs}`, { method, headers, body: body as any });
  }
  const text = async (r: Response) => r.text();
  async function put(k: string, body: Uint8Array | string, headers: Record<string, string> = {}) { const r = await call("PUT", k, { body, headers }); if (r.status === 412) return false; if (!r.ok) throw new Error(`S3 PUT ${r.status}: ${(await text(r)).slice(0, 200)}`); return true; }
  async function get(k: string): Promise<Uint8Array | null> { const r = await call("GET", k); if (r.status === 404) return null; if (!r.ok) throw new Error(`S3 GET ${r.status}`); return new Uint8Array(await r.arrayBuffer()); }
  async function list(pfx: string): Promise<string[]> {
    const out: string[] = []; let token: string | undefined;
    do {
      const q: Record<string, string> = { "list-type": "2", prefix: pfx }; if (token) q["continuation-token"] = token;
      const r = await call("GET", "", { query: q }); if (!r.ok) throw new Error(`S3 LIST ${r.status}`); const x = await text(r);
      for (const m of x.matchAll(/<Key>([^<]*)<\/Key>/g)) out.push(m[1].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">"));
      token = /<IsTruncated>true<\/IsTruncated>/.test(x) ? x.match(/<NextContinuationToken>([^<]*)<\/NextContinuationToken>/)?.[1] : undefined;
    } while (token);
    return out;
  }
  const pad = (n: number) => String(n).padStart(10, "0"); const revKey = (id: string, n: number) => key("docs", safe(id), pad(n) + ".json");
  const dec = (b: Uint8Array | null) => (b ? (JSON.parse(new TextDecoder().decode(b)) as StoredDoc) : null);
  const latest = async (id: string) => { const ks = (await list(key("docs", safe(id)) + "/")).sort(); const k = ks[ks.length - 1]; return k ? dec(await get(k)) : null; };
  return {
    documents: {
      get: latest,
      async put(id, d, expected) {
        const cur = await latest(id); if ((cur?.revision ?? null) !== expected) throw new ConflictError(cur!);
        const next: StoredDoc = { ...d, id, revision: String(Number(cur?.revision ?? 0) + 1), updatedAt: new Date().toISOString() };
        if (!(await put(revKey(id, Number(next.revision)), JSON.stringify(next), { "if-none-match": "*", "content-type": "application/json" }))) throw new ConflictError((await latest(id))!);
        return next;
      },
      async revisions(id) { const out = []; for (const k of (await list(key("docs", safe(id)) + "/")).sort()) { const d = dec(await get(k)); if (d) out.push({ revision: d.revision, updatedAt: d.updatedAt, updatedBy: d.updatedBy }); } return out; },
      async revision(id, rev) { if (!/^\d{1,10}$/.test(rev)) return null; return dec(await get(revKey(id, Number(rev)))); },
    },
    blobs: {
      async put(meta: BlobMeta, bytes) { await put(key("blobs", safe(meta.id) + ".bin"), bytes, { "content-type": "application/octet-stream" }); await put(key("blobs", safe(meta.id) + ".json"), JSON.stringify(meta)); },
      async get(id) { const m = await get(key("blobs", safe(id) + ".json")); if (!m) return null; const b = await get(key("blobs", safe(id) + ".bin")); return b ? { meta: JSON.parse(new TextDecoder().decode(m)) as BlobMeta, bytes: b } : null; },
    },
    rooms: { load: (r) => get(key("rooms", safe(r) + ".bin")), async save(r, s) { await put(key("rooms", safe(r) + ".bin"), s); } },
  };
}
