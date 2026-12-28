import { createRequire } from "node:module";
// loaded lazily through require so bundlers/test runners that do not know the (newer) node:sqlite builtin still load this package
const load = () => (createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite")).DatabaseSync;
import { ConflictError, ID_RE, type BlobMeta, type Storage, type StoredDoc } from "./stores";

const MAX_REVISIONS = 50;
/** SQLite storage (Node's built-in node:sqlite; file path or ":memory:"). Writes run in transactions, so optimistic concurrency holds across processes sharing the file. */
export function createSqliteStorage(file: string): Storage & { close(): void } {
  const DatabaseSync = load(); const db = new DatabaseSync(file); db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;");
  db.exec(`CREATE TABLE IF NOT EXISTS documents (id TEXT NOT NULL, revision INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (id, revision));
           CREATE TABLE IF NOT EXISTS blobs (id TEXT PRIMARY KEY, meta TEXT NOT NULL, bytes BLOB NOT NULL);
           CREATE TABLE IF NOT EXISTS rooms (room TEXT PRIMARY KEY, state BLOB NOT NULL);`);
  const safe = (id: string) => { if (!ID_RE.test(id)) throw new Error("invalid id"); return id; };
  const latest = db.prepare("SELECT body FROM documents WHERE id=? ORDER BY revision DESC LIMIT 1");
  const insert = db.prepare("INSERT INTO documents (id, revision, body) VALUES (?,?,?)");
  const prune = db.prepare("DELETE FROM documents WHERE id=? AND revision <= (SELECT MAX(revision) FROM documents WHERE id=?) - ?");
  const parse = (r: any): StoredDoc | null => (r ? (JSON.parse(r.body) as StoredDoc) : null);
  return {
    documents: {
      async get(id) { return parse(latest.get(safe(id))); },
      async put(id, d, expected) {
        safe(id); db.exec("BEGIN IMMEDIATE");
        try {
          const cur = parse(latest.get(id));
          if ((cur?.revision ?? null) !== expected) throw new ConflictError(cur!);
          const next: StoredDoc = { ...d, id, revision: String(Number(cur?.revision ?? 0) + 1), updatedAt: new Date().toISOString() };
          insert.run(id, Number(next.revision), JSON.stringify(next)); prune.run(id, id, MAX_REVISIONS); db.exec("COMMIT"); return next;
        } catch (e) { db.exec("ROLLBACK"); throw e; }
      },
      async revisions(id) { return db.prepare("SELECT body FROM documents WHERE id=? ORDER BY revision").all(safe(id)).map((r: any) => { const d = JSON.parse(r.body) as StoredDoc; return { revision: d.revision, updatedAt: d.updatedAt, updatedBy: d.updatedBy }; }); },
      async revision(id, rev) { return parse(db.prepare("SELECT body FROM documents WHERE id=? AND revision=?").get(safe(id), Number(rev))); },
    },
    blobs: {
      async put(meta, bytes) { db.prepare("INSERT OR REPLACE INTO blobs (id, meta, bytes) VALUES (?,?,?)").run(safe(meta.id), JSON.stringify(meta), bytes); },
      async get(id) { const r = db.prepare("SELECT meta, bytes FROM blobs WHERE id=?").get(safe(id)) as any; return r ? { meta: JSON.parse(r.meta) as BlobMeta, bytes: new Uint8Array(r.bytes) } : null; },
    },
    rooms: {
      async load(room) { const r = db.prepare("SELECT state FROM rooms WHERE room=?").get(safe(room)) as any; return r ? new Uint8Array(r.state) : null; },
      async save(room, state) { db.prepare("INSERT OR REPLACE INTO rooms (room, state) VALUES (?,?)").run(safe(room), state); },
    },
    close() { db.close(); },
  };
}
