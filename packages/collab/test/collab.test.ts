import { describe, it, expect, vi } from "vitest";
import * as Y from "yjs";
import { Awareness } from "y-protocols/awareness";
import { LocalRelay, Room, CollabProvider, readMessage, encodeUpdate, ProtocolError, type WebSocketLike, type RoomConnection } from "../src";

const text = (d: Y.Doc) => d.getText("t").toString();

describe("LocalRelay", () => {
  it("converges concurrent edits and merges offline edits on reconnect", () => {
    const a = new Y.Doc(), b = new Y.Doc(); const relay = new LocalRelay();
    const ra = relay.add(a); const rb = relay.add(b);
    a.getText("t").insert(0, "hello"); expect(text(b)).toBe("hello");
    rb.disconnect();
    a.getText("t").insert(5, " world"); b.getText("t").insert(0, ">> ");
    expect(text(a)).toBe("hello world"); expect(text(b)).toBe(">> hello");
    rb.reconnect();
    expect(text(a)).toBe(text(b)); expect(text(a)).toContain("world"); expect(text(a)).toContain(">>");
    ra.remove(); rb.remove();
  });
  it("shares awareness and clears it when a peer goes offline", () => {
    const a = new Y.Doc(), b = new Y.Doc(); const relay = new LocalRelay(); const aa = new Awareness(a), ab = new Awareness(b);
    const ra = relay.add(a, aa); relay.add(b, ab);
    aa.setLocalStateField("user", { name: "Ann" });
    expect(ab.getStates().get(a.clientID)).toMatchObject({ user: { name: "Ann" } });
    ra.disconnect(); expect(ab.getStates().has(a.clientID)).toBe(false);
  });
});

// A tiny in-memory WebSocket pair so the real provider/room code runs without a network.
class FakeSocket implements WebSocketLike {
  binaryType = "blob"; readyState = 0; onopen: any = null; onclose: any = null; onmessage: any = null; onerror: any = null; peer!: FakeSocket;
  constructor(public url: string, public protocols?: string | string[]) {}
  send(d: Uint8Array) { const c = new Uint8Array(d); queueMicrotask(() => this.peer.readyState === 1 && this.peer.onmessage?.({ data: c.buffer })); }
  close(code = 1000, reason = "") { if (this.readyState === 3) return; this.readyState = 3; queueMicrotask(() => { this.onclose?.({ code, reason }); if (this.peer.readyState !== 3) { this.peer.readyState = 3; this.peer.onclose?.({ code, reason }); } }); }
}
function wire(room: Room, opts: { readOnly?: boolean; refuse?: number } = {}) {
  const sockets: FakeSocket[] = [];
  const Impl = class extends FakeSocket {
    constructor(url: string, protocols?: string | string[]) {
      super(url, protocols); sockets.push(this);
      const server = new FakeSocket(url); server.readyState = 1; this.peer = server; server.peer = this;
      const conn: RoomConnection = { send: (d) => server.send(d), close: (c, r) => server.close(c, r) };
      queueMicrotask(async () => {
        if (opts.refuse) { server.close(opts.refuse, "nope"); return; }
        this.readyState = 1; this.onopen?.({}); await room.join(conn, { readOnly: opts.readOnly });
      });
      server.onmessage = (ev: any) => room.message(conn, new Uint8Array(ev.data));
      server.onclose = () => room.leave(conn);
    }
  };
  return { Impl: Impl as any, sockets };
}
const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));

describe("Room + CollabProvider (in-memory sockets)", () => {
  it("syncs two clients through the room and persists", async () => {
    const saved: Uint8Array[] = [];
    const room = new Room("r1", { save: (_n, s) => { saved.push(s); }, saveDebounceMs: 5 });
    const { Impl } = wire(room);
    const d1 = new Y.Doc(), d2 = new Y.Doc();
    const p1 = new CollabProvider({ url: "ws://x", room: "r1", doc: d1, WebSocketImpl: Impl }), p2 = new CollabProvider({ url: "ws://x", room: "r1", doc: d2, WebSocketImpl: Impl });
    await tick(); expect(p1.status).toBe("connected");
    d1.getText("t").insert(0, "from one"); await tick();
    expect(text(d2)).toBe("from one"); expect(text(room.doc)).toBe("from one");
    d2.getText("t").insert(8, " + two"); await tick();
    expect(text(d1)).toBe("from one + two");
    await tick(20); expect(saved.length).toBeGreaterThan(0);
    const restored = new Y.Doc(); Y.applyUpdate(restored, saved[saved.length - 1]); expect(text(restored)).toBe("from one + two");
    p1.destroy(); p2.destroy(); await room.dispose();
  });
  it("loads persisted state for new rooms and sends it to joiners", async () => {
    const seed = new Y.Doc(); seed.getText("t").insert(0, "persisted");
    const room = new Room("r2", { load: () => Y.encodeStateAsUpdate(seed) });
    const { Impl } = wire(room); const d = new Y.Doc();
    const p = new CollabProvider({ url: "ws://x", room: "r2", doc: d, WebSocketImpl: Impl });
    await tick(); expect(text(d)).toBe("persisted"); expect(p.synced).toBe(true);
    p.destroy(); await room.dispose();
  });
  it("read-only connections can receive but their edits are dropped", async () => {
    const room = new Room("r3"); room.doc.getText("t").insert(0, "base");
    const { Impl } = wire(room, { readOnly: true }); const d = new Y.Doc();
    const p = new CollabProvider({ url: "ws://x", room: "r3", doc: d, WebSocketImpl: Impl });
    await tick(); expect(text(d)).toBe("base");
    d.getText("t").insert(4, " hacked"); await tick();
    expect(text(room.doc)).toBe("base");
    p.destroy(); await room.dispose();
  });
  it("reconnects with backoff after a drop and merges offline edits; does not retry after a policy close", async () => {
    const room = new Room("r4"); const w = wire(room); const d = new Y.Doc();
    const p = new CollabProvider({ url: "ws://x", room: "r4", doc: d, WebSocketImpl: w.Impl, baseBackoffMs: 5, maxBackoffMs: 20 });
    const statuses: string[] = []; p.on("status", (s) => statuses.push(s.status));
    await tick(); w.sockets[0].close(1006); await tick(2);
    d.getText("t").insert(0, "offline edit"); // while disconnected
    await tick(80);
    expect(statuses).toEqual(expect.arrayContaining(["disconnected", "connected"]));
    expect(text(room.doc)).toBe("offline edit");
    p.destroy(); await room.dispose();
    const w2 = wire(new Room("r5"), { refuse: 4401 }); const p2 = new CollabProvider({ url: "ws://x", room: "r5", doc: new Y.Doc(), WebSocketImpl: w2.Impl, baseBackoffMs: 2 });
    await tick(60); expect(w2.sockets.length).toBe(1); p2.destroy();
  });
  it("sends the token as a sub-protocol, not in the URL", async () => {
    const room = new Room("r6"); const w = wire(room);
    const p = new CollabProvider({ url: "ws://x/collab", room: "a b", doc: new Y.Doc(), WebSocketImpl: w.Impl, token: async () => "jwt.abc" });
    await tick(); expect(w.sockets[0].url).toBe("ws://x/collab/a%20b"); expect(w.sockets[0].protocols).toEqual(["ips-collab", "token.jwt.abc"]);
    p.destroy(); await room.dispose();
  });
  it("closes connections that send garbage, oversized updates, or flood", async () => {
    const closes: [number, string][] = []; const conn: RoomConnection = { send() {}, close: (c, r) => closes.push([c ?? 0, r ?? ""]) };
    const room = new Room("r7", { maxUpdateBytes: 100, maxMessagesPerSecond: 5 });
    await room.join(conn); room.message(conn, new Uint8Array([9, 9, 9])); expect(closes[0][0]).toBe(1007);
    const big = new Y.Doc(); big.getText("t").insert(0, "x".repeat(500));
    const c2: [number, string][] = []; const conn2: RoomConnection = { send() {}, close: (c, r) => c2.push([c ?? 0, r ?? ""]) }; await room.join(conn2);
    room.message(conn2, encodeUpdate(Y.encodeStateAsUpdate(big))); expect(c2[0][0]).toBe(1009);
    const c3: [number, string][] = []; const conn3: RoomConnection = { send() {}, close: (c, r) => c3.push([c ?? 0, r ?? ""]) }; await room.join(conn3);
    for (let i = 0; i < 10; i++) room.message(conn3, new Uint8Array([1, 0]));
    expect(c3.some(([c]) => c === 1008)).toBe(true);
    await room.dispose();
  });
  it("readMessage throws ProtocolError on malformed frames", () => {
    expect(() => readMessage(new Uint8Array([0, 7]), new Y.Doc(), new Awareness(new Y.Doc()), null)).toThrowError(ProtocolError);
    expect(() => readMessage(new Uint8Array([]), new Y.Doc(), new Awareness(new Y.Doc()), null)).toThrowError(ProtocolError);
  });
});
void vi;

import { createMemoryBus } from "../src";
describe("Room bus (multi-process fan-out)", () => {
  const tick = () => new Promise((r) => setTimeout(r, 10));
  it("replicates edits and awareness between two rooms, and a late node catches up from peers", async () => {
    const bus = createMemoryBus(); const a = new Room("r", { bus, nodeId: "A" }); const b = new Room("r", { bus, nodeId: "B" }); await tick();
    a.doc.getText("t").insert(0, "from A"); await tick(); expect(text(b.doc)).toBe("from A");
    b.doc.getText("t").insert(0, ">> "); await tick(); expect(text(a.doc)).toBe(">> from A");
    a.awareness.setLocalState({ user: "Ann" }); await tick(); expect([...b.awareness.getStates().values()]).toContainEqual({ user: "Ann" });
    const c = new Room("r", { bus, nodeId: "C" }); await tick(); await tick(); expect(text(c.doc)).toBe(">> from A");
    await a.dispose(); await b.dispose(); await c.dispose();
  });
  it("does not loop updates, ignores malformed peer messages and survives a failing bus", async () => {
    const bus = createMemoryBus(); const seen: string[] = []; const spy = { publish: (r: string, m: any) => { seen.push(m.kind); return bus.publish(r, m); }, subscribe: bus.subscribe };
    const a = new Room("x", { bus: spy, nodeId: "A" }); const b = new Room("x", { bus: spy, nodeId: "B" }); await tick(); const before = seen.length;
    a.doc.getText("t").insert(0, "1"); await tick(); await tick(); expect(seen.length - before).toBe(1); expect(text(b.doc)).toBe("1");   // exactly one publish, no echo
    bus.publish("x", { from: "evil", kind: "update", data: new Uint8Array([9, 9, 9]) }); await tick(); expect(text(a.doc)).toBe("1");
    const broken = new Room("y", { bus: { publish() { throw new Error("down"); }, subscribe: () => () => {} }, nodeId: "Z" }); await tick(); broken.doc.getText("t").insert(0, "ok"); expect(text(broken.doc)).toBe("ok");
    await a.dispose(); await b.dispose(); await broken.dispose();
  });
});
