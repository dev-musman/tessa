import * as Y from "yjs";
import { Awareness, removeAwarenessStates, applyAwarenessUpdate, encodeAwarenessUpdate } from "y-protocols/awareness";
import { encodeSyncStep1, encodeUpdate, encodeAwareness, readMessage, ProtocolError } from "./protocol";

export type RoomConnection = { send(data: Uint8Array): void; close(code?: number, reason?: string): void };
/**
 * Fan-out between several server processes that host the same room (horizontal scaling). The host supplies the transport (Redis pub/sub, NATS, …);
 * messages are opaque bytes tagged with the sender, and a bus must NOT deliver a node its own messages back (or may; Room ignores its own nodeId).
 */
export type RoomBus = { publish(room: string, msg: BusMessage): void | Promise<void>; subscribe(room: string, handler: (msg: BusMessage) => void): (() => void) | Promise<() => void> };
export type BusMessage = { from: string; kind: "update" | "awareness" | "sync-req"; data: Uint8Array };
export type RoomOptions = {
  /** Cross-process fan-out (see RoomBus). Without it a room lives in exactly one process. */
  bus?: RoomBus; nodeId?: string;
  /** Load persisted state (a Y update) for the room, if any. */
  load?: (name: string) => Promise<Uint8Array | null> | Uint8Array | null;
  /** Persist the full state; called debounced after changes and on dispose. */
  save?: (name: string, state: Uint8Array) => Promise<void> | void;
  saveDebounceMs?: number; maxUpdateBytes?: number; maxDocBytes?: number; maxMessagesPerSecond?: number;
};

/** Server-side room: one authoritative Y.Doc, many connections. Transport-agnostic (the HTTP server wires WebSockets to it). */
export class Room {
  readonly doc = new Y.Doc(); readonly awareness = new Awareness(this.doc);
  private conns = new Map<RoomConnection, { clients: Set<number>; readOnly: boolean; count: number; windowStart: number }>();
  private joining = new Map<RoomConnection, Uint8Array[]>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null; private disposed = false; private ready: Promise<void>;
  private nodeId = Math.random().toString(36).slice(2) + Date.now().toString(36); private unbus: (() => void) | null = null;
  private publish(kind: BusMessage["kind"], data: Uint8Array) { const b = this.opts.bus; if (!b) return; try { void Promise.resolve(b.publish(this.name, { from: this.nodeId, kind, data })).catch(() => {}); } catch { /* a failing bus must not break local editing */ } }
  constructor(readonly name: string, private opts: RoomOptions = {}) {
    this.awareness.setLocalState(null); if (opts.nodeId) this.nodeId = opts.nodeId;
    this.ready = Promise.resolve(opts.load?.(name)).then(async (s) => {
      if (s) Y.applyUpdate(this.doc, s, "load");
      if (opts.bus) {
        const u = await opts.bus.subscribe(name, (m) => this.fromBus(m)); if (this.disposed) u(); else this.unbus = u;
        this.publish("sync-req", Y.encodeStateVector(this.doc)); // ask peers for anything newer than what storage had
      }
    });
    this.doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin !== "bus" && origin !== "load") this.publish("update", update);
      for (const c of this.conns.keys()) if (c !== origin) c.send(encodeUpdate(update));
      if (origin !== "load") this.scheduleSave();
      if (this.opts.maxDocBytes && Y.encodeStateAsUpdate(this.doc).length > this.opts.maxDocBytes) for (const c of this.conns.keys()) c.close(1009, "document too large");
    });
    this.awareness.on("update", ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      const changed = [...added, ...updated, ...removed];
      if (origin !== "bus" && origin !== "load-bus") this.publish("awareness", encodeAwarenessUpdate(this.awareness, changed));
      const buf = encodeAwareness(this.awareness, changed);
      const info = origin && typeof origin === "object" ? this.conns.get(origin as RoomConnection) : undefined;
      if (info) { added.forEach((c) => info.clients.add(c)); removed.forEach((c) => info.clients.delete(c)); }
      for (const c of this.conns.keys()) c.send(buf);
    });
  }
  private fromBus(m: BusMessage) {
    if (this.disposed || m.from === this.nodeId) return;
    try {
      if (m.kind === "update") { if (m.data.length <= (this.opts.maxUpdateBytes ?? 5 * 1024 * 1024)) Y.applyUpdate(this.doc, m.data, "bus"); }
      else if (m.kind === "awareness") applyAwarenessUpdate(this.awareness, m.data, "bus");
      else if (m.kind === "sync-req") { const diff = Y.encodeStateAsUpdate(this.doc, m.data); if (diff.length > 2) this.publish("update", diff); }
    } catch { /* ignore malformed peer traffic */ }
  }
  get connectionCount() { return this.conns.size; }
  async join(conn: RoomConnection, opts: { readOnly?: boolean } = {}) {
    this.joining.set(conn, []); // frames that arrive while persisted state is still loading are queued, not lost
    await this.ready;
    const queued = this.joining.get(conn); this.joining.delete(conn);
    if (this.disposed || !queued) { conn.close(1001, "room closed"); return; }
    this.conns.set(conn, { clients: new Set(), readOnly: !!opts.readOnly, count: 0, windowStart: Date.now() });
    conn.send(encodeSyncStep1(this.doc));
    const states = this.awareness.getStates();
    if (states.size) conn.send(encodeAwareness(this.awareness, Array.from(states.keys())));
    for (const m of queued) this.message(conn, m);
  }
  message(conn: RoomConnection, data: Uint8Array) {
    const q = this.joining.get(conn); if (q) { if (q.length < 1000) q.push(data); return; }
    const info = this.conns.get(conn); if (!info || this.disposed) return;
    const now = Date.now(); if (now - info.windowStart > 1000) { info.windowStart = now; info.count = 0; }
    if (++info.count > (this.opts.maxMessagesPerSecond ?? 500)) { conn.close(1008, "rate limit"); return; }
    try {
      const r = readMessage(data, this.doc, this.awareness, conn, { readOnly: info.readOnly, maxUpdateBytes: this.opts.maxUpdateBytes ?? 5 * 1024 * 1024 });
      if (r.reply) conn.send(r.reply);
    } catch (e) { conn.close(e instanceof ProtocolError && e.code === "TOO_LARGE" ? 1009 : 1007, e instanceof Error ? e.message : "bad message"); }
  }
  leave(conn: RoomConnection) {
    this.joining.delete(conn);
    const info = this.conns.get(conn); if (!info) return;
    this.conns.delete(conn);
    removeAwarenessStates(this.awareness, Array.from(info.clients), null);
  }
  private scheduleSave() {
    if (!this.opts.save || this.saveTimer) return;
    this.saveTimer = setTimeout(() => { this.saveTimer = null; void this.flush(); }, this.opts.saveDebounceMs ?? 1000);
  }
  async flush() { if (this.opts.save) await this.opts.save(this.name, Y.encodeStateAsUpdate(this.doc)); }
  async dispose() {
    this.disposed = true; this.unbus?.(); this.unbus = null; if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; }
    await this.flush(); for (const c of this.conns.keys()) c.close(1001, "room closed"); this.conns.clear(); this.awareness.destroy(); this.doc.destroy();
  }
}

/** In-process RoomBus, for tests and single-machine multi-room setups. Production: implement RoomBus over Redis/NATS. Delivery is asynchronous, like a real broker. */
export function createMemoryBus(): RoomBus {
  const subs = new Map<string, Set<(m: BusMessage) => void>>();
  return {
    publish(room, msg) { for (const h of subs.get(room) ?? []) queueMicrotask(() => h({ ...msg, data: msg.data.slice() })); },
    subscribe(room, h) { const s = subs.get(room) ?? new Set(); subs.set(room, s); s.add(h); return () => { s.delete(h); }; },
  };
}
