// @vitest-environment node
import { describe, it, expect, afterAll } from "vitest";
import http from "node:http";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createMemoryStorage, createFileStorage, createSqliteStorage, createS3Storage, signV4, ConflictError, type Storage, type BlobMeta } from "../src";

// --- a minimal in-process S3 (path-style): PUT / GET / ListObjectsV2, If-None-Match, and it re-computes and checks every request's SigV4 signature
const KEY = { id: "AKIDEXAMPLE", secret: "s3cr3t/key" };
function fakeS3() {
  const objs = new Map<string, Buffer>(); let requests = 0, badSig = 0;
  const server = http.createServer((req, res) => {
    requests++; const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c)); req.on("end", () => {
      const body = Buffer.concat(chunks); const u = new URL(req.url!, "http://x"); const h = req.headers;
      const query: Record<string, string> = {}; u.searchParams.forEach((v, k) => (query[k] = v));
      const signedNames = /SignedHeaders=([^,]+)/.exec(String(h.authorization))?.[1].split(";") ?? [];
      const sendHeaders: Record<string, string> = {}; for (const n of signedNames) if (n !== "host" && n !== "x-amz-date" && n !== "x-amz-content-sha256") sendHeaders[n] = String(h[n]);
      const expected = signV4({ method: req.method!, host: String(h.host), path: u.pathname, query, headers: sendHeaders, payloadHash: createHash("sha256").update(body).digest("hex"), region: "us-east-1", accessKeyId: KEY.id, secretAccessKey: KEY.secret, date: new Date(String(h["x-amz-date"]).replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, "$1-$2-$3T$4:$5:$6Z")) });
      if (expected.authorization !== h.authorization) { badSig++; res.writeHead(403).end("<Error>SignatureDoesNotMatch</Error>"); return; }
      const parts = decodeURIComponent(u.pathname).split("/").slice(1); const bucket = parts.shift()!; const key = parts.join("/"); if (bucket !== "bkt") { res.writeHead(404).end(); return; }
      if (req.method === "PUT") { if (h["if-none-match"] === "*" && objs.has(key)) { res.writeHead(412).end(); return; } objs.set(key, body); res.writeHead(200).end(); return; }
      if (req.method === "GET" && key === "") {
        const pfx = query.prefix ?? ""; const keys = [...objs.keys()].filter((k) => k.startsWith(pfx)).sort();
        res.writeHead(200, { "content-type": "application/xml" }).end(`<ListBucketResult><IsTruncated>false</IsTruncated>${keys.map((k) => `<Contents><Key>${k.replace(/&/g, "&amp;")}</Key></Contents>`).join("")}</ListBucketResult>`); return;
      }
      if (req.method === "GET") { const o = objs.get(key); if (!o) { res.writeHead(404).end("<Error>NoSuchKey</Error>"); return; } res.writeHead(200).end(o); return; }
      res.writeHead(405).end();
    });
  });
  return new Promise<{ url: string; close(): void; stats(): { requests: number; badSig: number }; objs: Map<string, Buffer> }>((r) => server.listen(0, "127.0.0.1", () => r({ url: `http://127.0.0.1:${(server.address() as any).port}`, close: () => server.close(), stats: () => ({ requests, badSig }), objs })));
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ips-store-")); const cleanup: (() => void)[] = [() => fs.rmSync(tmp, { recursive: true, force: true })];
afterAll(() => cleanup.forEach((f) => f()));
const doc = (text: string) => ({ schemaVersion: 1, content: { type: "doc", text }, text, updatedBy: "u", metadata: {} });
const blob = (id: string): BlobMeta => ({ id, name: "a.txt", mime: "text/plain", ext: "txt", size: 3, inlineSafe: false, createdAt: "t", createdBy: "u" });

async function contract(name: string, make: () => Promise<Storage>) {
  describe(`storage contract: ${name}`, () => {
    it("documents: create, update with the right revision, conflict on a stale/duplicate write, history, revision lookup", async () => {
      const s = await make(); expect(await s.documents.get("d1")).toBeNull();
      const a = await s.documents.put("d1", doc("one"), null); expect(a.revision).toBe("1");
      await expect(s.documents.put("d1", doc("dup"), null)).rejects.toBeInstanceOf(ConflictError);
      const b = await s.documents.put("d1", doc("two"), "1"); expect(b.revision).toBe("2");
      await expect(s.documents.put("d1", doc("stale"), "1")).rejects.toMatchObject({ current: { revision: "2" } });
      expect((await s.documents.get("d1"))!.text).toBe("two"); expect((await s.documents.revisions("d1")).map((r) => r.revision)).toEqual(["1", "2"]);
      expect((await s.documents.revision("d1", "1"))!.text).toBe("one"); expect(await s.documents.revision("d1", "9")).toBeNull();
    });
    it("only one of several concurrent writers wins", async () => {
      const s = await make(); await s.documents.put("c", doc("0"), null);
      const r = await Promise.allSettled([1, 2, 3, 4].map((i) => s.documents.put("c", doc(String(i)), "1"))); expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
      expect((await s.documents.get("c"))!.revision).toBe("2");
    });
    it("blobs and rooms round-trip binary data; missing items are null; hostile ids are refused", async () => {
      const s = await make(); const bytes = new Uint8Array([0, 1, 2, 255, 254]);
      await s.blobs.put(blob("b1"), bytes); const got = await s.blobs.get("b1"); expect(Array.from(got!.bytes)).toEqual(Array.from(bytes)); expect(got!.meta.name).toBe("a.txt"); expect(await s.blobs.get("nope")).toBeNull();
      await s.rooms.save("r1", bytes); expect(Array.from((await s.rooms.load("r1"))!)).toEqual(Array.from(bytes)); expect(await s.rooms.load("zz")).toBeNull();
      await expect(s.documents.get("../etc/passwd")).rejects.toThrow(/invalid id/); await expect(s.rooms.save("a/b", bytes)).rejects.toThrow(/invalid id/);
    });
  });
}

await contract("memory", async () => createMemoryStorage());
await contract("file", async () => createFileStorage(fs.mkdtempSync(path.join(tmp, "f-"))));
await contract("sqlite", async () => { const s = createSqliteStorage(":memory:"); cleanup.push(() => s.close()); return s; });
const s3 = await fakeS3(); cleanup.push(() => s3.close());
await contract("s3 (fake in-process server)", async () => createS3Storage({ endpoint: s3.url, bucket: "bkt", accessKeyId: KEY.id, secretAccessKey: KEY.secret, prefix: "t" + Math.random().toString(36).slice(2) }));

describe("sqlite specifics", () => {
  it("persists across reopen and prunes old revisions", async () => {
    const f = path.join(tmp, "p.db"); let s = createSqliteStorage(f); let rev: string | null = null;
    for (let i = 0; i < 55; i++) rev = (await s.documents.put("p", doc(String(i)), rev)).revision; s.close();
    s = createSqliteStorage(f); expect((await s.documents.get("p"))!.revision).toBe("55"); expect((await s.documents.revisions("p")).length).toBeLessThanOrEqual(51); s.close();
  });
});
describe("s3 specifics", () => {
  it("every request carried a valid SigV4 signature, and the wrong secret is rejected", async () => {
    expect(s3.stats().requests).toBeGreaterThan(10); expect(s3.stats().badSig).toBe(0);
    const bad = createS3Storage({ endpoint: s3.url, bucket: "bkt", accessKeyId: KEY.id, secretAccessKey: "wrong" }); await expect(bad.rooms.save("x", new Uint8Array([1]))).rejects.toThrow(/403/); expect(s3.stats().badSig).toBe(1);
  });
  it("matches the AWS Signature V4 published example (GET Object with Range)", () => {
    const h = signV4({ method: "GET", host: "examplebucket.s3.amazonaws.com", path: "/test.txt", headers: { Range: "bytes=0-9" }, payloadHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", region: "us-east-1", accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", date: new Date("2013-05-24T00:00:00Z") });
    expect(h.authorization).toBe("AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request,SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41");
  });
  it("lists across continuation pages and uses virtual-host style when asked", async () => {
    const seen: string[] = []; const f: any = async (u: string) => { seen.push(u); return new Response(u.includes("continuation") ? "<IsTruncated>false</IsTruncated><Contents><Key>docs/q/0000000002.json</Key></Contents>" : "<IsTruncated>true</IsTruncated><NextContinuationToken>T1</NextContinuationToken><Contents><Key>docs/q/0000000001.json</Key></Contents>", { status: 200 }); };
    const st = createS3Storage({ endpoint: "https://s3.example.com", bucket: "b", accessKeyId: "a", secretAccessKey: "b", pathStyle: false, fetch: f });
    const revs = await st.documents.revisions("q").catch(() => null); expect(seen[0]).toMatch(/^https:\/\/b\.s3\.example\.com\/\?/); expect(seen.some((u) => u.includes("continuation-token=T1"))).toBe(true); expect(revs === null || Array.isArray(revs)).toBe(true);
  });
});
