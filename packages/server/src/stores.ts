import fs from "node:fs/promises";
import path from "node:path";

export const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export class ConflictError extends Error { constructor(public current: StoredDoc) { super("Revision conflict"); this.name = "ConflictError"; } }
export type StoredDoc = { id: string; revision: string; schemaVersion: number; content: unknown; text: string; updatedAt: string; updatedBy: string; metadata: Record<string, unknown> };
export type BlobMeta = { id: string; name: string; mime: string; ext: string; size: number; inlineSafe: boolean; createdAt: string; createdBy: string };

export interface DocumentStore {
  get(id: string): Promise<StoredDoc | null>;
  /** Optimistic concurrency: `expected` must equal the current revision (null = must not exist). Throws ConflictError otherwise. */
  put(id: string, doc: Omit<StoredDoc, "revision" | "id" | "updatedAt">, expected: string | null): Promise<StoredDoc>;
  revisions(id: string): Promise<{ revision: string; updatedAt: string; updatedBy: string }[]>;
  revision(id: string, rev: string): Promise<StoredDoc | null>;
}
export interface BlobStore { put(meta: BlobMeta, bytes: Uint8Array): Promise<void>; get(id: string): Promise<{ meta: BlobMeta; bytes: Uint8Array } | null> }
export interface RoomStore { load(room: string): Promise<Uint8Array | null>; save(room: string, state: Uint8Array): Promise<void> }
export type Storage = { documents: DocumentStore; blobs: BlobStore; rooms: RoomStore };

const MAX_REVISIONS = 50;
export function createMemoryStorage(): Storage {
  const chk = (id: string) => { if (!ID_RE.test(id)) throw new Error("invalid id"); return id; };
  const docs = new Map<string, StoredDoc[]>(); const blobs = new Map<string, { meta: BlobMeta; bytes: Uint8Array }>(); const rooms = new Map<string, Uint8Array>();
  return {
    documents: {
      async get(id) { const l = docs.get(chk(id)); return l ? l[l.length - 1] : null; },
      async put(id, d, expected) {
        chk(id); const l = docs.get(id) ?? []; const cur = l[l.length - 1] ?? null;
        if ((cur?.revision ?? null) !== expected) throw new ConflictError(cur!);
        const next: StoredDoc = { ...d, id, revision: String(Number(cur?.revision ?? 0) + 1), updatedAt: new Date().toISOString() };
        l.push(next); if (l.length > MAX_REVISIONS) l.shift(); docs.set(id, l); return next;
      },
      async revisions(id) { return (docs.get(id) ?? []).map(({ revision, updatedAt, updatedBy }) => ({ revision, updatedAt, updatedBy })); },
      async revision(id, rev) { return docs.get(id)?.find((d) => d.revision === rev) ?? null; },
    },
    blobs: { async put(meta, bytes) { blobs.set(chk(meta.id), { meta, bytes }); }, async get(id) { return blobs.get(chk(id)) ?? null; } },
    rooms: { async load(r) { return rooms.get(chk(r)) ?? null; }, async save(r, s) { rooms.set(chk(r), s); } },
  };
}

/** Files under `dir`; ids are validated, writes are atomic (temp file + rename). Single-process only (no cross-process locking). */
export function createFileStorage(dir: string): Storage {
  const safe = (id: string) => { if (!ID_RE.test(id)) throw new Error("invalid id"); return id; };
  const atomic = async (file: string, data: string | Uint8Array) => { await fs.mkdir(path.dirname(file), { recursive: true }); const tmp = file + "." + process.pid + "." + Math.random().toString(36).slice(2) + ".tmp"; await fs.writeFile(tmp, data); await fs.rename(tmp, file); };
  const readJson = async <T>(f: string): Promise<T | null> => { try { return JSON.parse(await fs.readFile(f, "utf8")) as T; } catch (e: any) { if (e.code === "ENOENT") return null; throw e; } };
  const locks = new Map<string, Promise<unknown>>();
  const serial = <T>(key: string, fn: () => Promise<T>): Promise<T> => { const p = (locks.get(key) ?? Promise.resolve()).then(fn, fn); locks.set(key, p.catch(() => {})); return p; };
  return {
    documents: {
      async get(id) { const l = await readJson<StoredDoc[]>(path.join(dir, "docs", safe(id) + ".json")); return l ? l[l.length - 1] : null; },
      put: (id, d, expected) => serial("d:" + id, async () => {
        const f = path.join(dir, "docs", safe(id) + ".json"); const l = (await readJson<StoredDoc[]>(f)) ?? []; const cur = l[l.length - 1] ?? null;
        if ((cur?.revision ?? null) !== expected) throw new ConflictError(cur!);
        const next: StoredDoc = { ...d, id, revision: String(Number(cur?.revision ?? 0) + 1), updatedAt: new Date().toISOString() };
        l.push(next); while (l.length > MAX_REVISIONS) l.shift(); await atomic(f, JSON.stringify(l)); return next;
      }),
      async revisions(id) { return ((await readJson<StoredDoc[]>(path.join(dir, "docs", safe(id) + ".json"))) ?? []).map(({ revision, updatedAt, updatedBy }) => ({ revision, updatedAt, updatedBy })); },
      async revision(id, rev) { return ((await readJson<StoredDoc[]>(path.join(dir, "docs", safe(id) + ".json"))) ?? []).find((d) => d.revision === rev) ?? null; },
    },
    blobs: {
      async put(meta, bytes) { await atomic(path.join(dir, "blobs", safe(meta.id) + ".bin"), bytes); await atomic(path.join(dir, "blobs", safe(meta.id) + ".json"), JSON.stringify(meta)); },
      async get(id) { const meta = await readJson<BlobMeta>(path.join(dir, "blobs", safe(id) + ".json")); if (!meta) return null; return { meta, bytes: new Uint8Array(await fs.readFile(path.join(dir, "blobs", safe(id) + ".bin"))) }; },
    },
    rooms: {
      async load(r) { try { return new Uint8Array(await fs.readFile(path.join(dir, "rooms", safe(r) + ".bin"))); } catch (e: any) { if (e.code === "ENOENT") return null; throw e; } },
      save: (r, s) => serial("r:" + r, () => atomic(path.join(dir, "rooms", safe(r) + ".bin"), s)),
    },
  };
}
