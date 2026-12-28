import * as Y from "yjs";
import { Awareness, removeAwarenessStates } from "y-protocols/awareness";
import { encodeSyncStep1, encodeUpdate, encodeAwareness, readMessage } from "./protocol";

export type ProviderStatus = "connecting" | "connected" | "disconnected";
export type WebSocketLike = { binaryType: string; readyState: number; send(d: Uint8Array): void; close(code?: number, reason?: string): void; onopen: any; onclose: any; onmessage: any; onerror: any };
export type WebSocketCtor = new (url: string, protocols?: string | string[]) => WebSocketLike;

export type ProviderOptions = {
  url: string; room: string; doc: Y.Doc; awareness?: Awareness;
  /** Sent as a WebSocket sub-protocol (not in the URL, so it is not written to access logs). */
  token?: string | (() => string | Promise<string>);
  WebSocketImpl?: WebSocketCtor; autoConnect?: boolean; maxBackoffMs?: number; baseBackoffMs?: number;
};
type Handler = (...a: any[]) => void;

/** WebSocket provider speaking the y-websocket framing, with reconnect + automatic state exchange (offline edits merge on reconnect). */
export class CollabProvider {
  readonly doc: Y.Doc; readonly awareness: Awareness; readonly room: string;
  status: ProviderStatus = "disconnected"; synced = false;
  private ws: WebSocketLike | null = null; private attempts = 0; private timer: ReturnType<typeof setTimeout> | null = null; private shouldConnect = false; private destroyed = false;
  private handlers = new Map<string, Set<Handler>>();
  private onDocUpdate = (update: Uint8Array, origin: unknown) => { if (origin !== this) this.send(encodeUpdate(update)); };
  private onAwareness = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
    if (origin === this) return;
    const changed = [...added, ...updated, ...removed].filter((c) => c === this.doc.clientID);
    if (changed.length) this.send(encodeAwareness(this.awareness, changed));
  };
  private onUnload = () => { removeAwarenessStates(this.awareness, [this.doc.clientID], "unload"); };

  constructor(private opts: ProviderOptions) {
    this.doc = opts.doc; this.room = opts.room; this.awareness = opts.awareness ?? new Awareness(opts.doc);
    this.doc.on("update", this.onDocUpdate); this.awareness.on("update", this.onAwareness);
    if (typeof window !== "undefined") window.addEventListener("beforeunload", this.onUnload);
    if (opts.autoConnect !== false) this.connect();
  }
  on(ev: "status" | "synced" | "error" | "close", cb: Handler) { let s = this.handlers.get(ev); if (!s) this.handlers.set(ev, (s = new Set())); s.add(cb); return () => s!.delete(cb); }
  private emit(ev: string, p?: unknown) { this.handlers.get(ev)?.forEach((cb) => { try { cb(p); } catch (e) { console.error(e); } }); }
  private setStatus(s: ProviderStatus) { if (this.status !== s) { this.status = s; this.emit("status", { status: s }); } }
  private send(data: Uint8Array) { if (this.ws && this.ws.readyState === 1) this.ws.send(data); }

  connect() {
    if (this.destroyed) return;
    this.shouldConnect = true;
    if (this.ws) return;
    this.setStatus("connecting");
    void this.open();
  }
  private async open() {
    const Impl = this.opts.WebSocketImpl ?? (globalThis as any).WebSocket as WebSocketCtor;
    let token = ""; try { token = typeof this.opts.token === "function" ? await this.opts.token() : this.opts.token ?? ""; } catch (e) { this.emit("error", e); }
    if (!this.shouldConnect || this.destroyed) return;
    const protocols = ["ips-collab", ...(token ? ["token." + token] : [])];
    let ws: WebSocketLike;
    try { ws = new Impl(`${this.opts.url.replace(/\/$/, "")}/${encodeURIComponent(this.room)}`, protocols); } catch (e) { this.emit("error", e); this.scheduleReconnect(); return; }
    ws.binaryType = "arraybuffer"; this.ws = ws;
    ws.onopen = () => {
      this.attempts = 0; this.setStatus("connected");
      this.send(encodeSyncStep1(this.doc));
      if (this.awareness.getLocalState() !== null) this.send(encodeAwareness(this.awareness, [this.doc.clientID]));
    };
    ws.onmessage = (ev: { data: ArrayBuffer | Uint8Array }) => {
      try {
        const r = readMessage(new Uint8Array(ev.data as ArrayBuffer), this.doc, this.awareness, this);
        if (r.reply) this.send(r.reply);
        if (r.syncStep2 && !this.synced) { this.synced = true; this.emit("synced", { synced: true }); }
      } catch (e) { this.emit("error", e); }
    };
    ws.onerror = (e: unknown) => this.emit("error", e);
    ws.onclose = (ev: { code?: number; reason?: string }) => {
      this.ws = null; this.synced = false;
      // everyone else's cursors are stale once we are offline
      const others = Array.from(this.awareness.getStates().keys()).filter((c) => c !== this.doc.clientID);
      removeAwarenessStates(this.awareness, others, this);
      this.setStatus("disconnected"); this.emit("close", { code: ev?.code, reason: ev?.reason });
      if (ev?.code === 1008 || ev?.code === 4401 || ev?.code === 4403) { this.shouldConnect = false; return; } // policy / unauthorized: do not hammer the server
      if (this.shouldConnect && !this.destroyed) this.scheduleReconnect();
    };
  }
  private scheduleReconnect() {
    if (this.timer || this.destroyed) return;
    const base = this.opts.baseBackoffMs ?? 500, max = this.opts.maxBackoffMs ?? 15000;
    const delay = Math.min(max, base * 2 ** this.attempts++) * (0.75 + Math.random() * 0.5);
    this.timer = setTimeout(() => { this.timer = null; if (this.shouldConnect && !this.ws) { this.setStatus("connecting"); void this.open(); } }, delay);
  }
  disconnect() { this.shouldConnect = false; if (this.timer) { clearTimeout(this.timer); this.timer = null; } this.ws?.close(1000); }
  destroy() {
    if (this.destroyed) return;
    removeAwarenessStates(this.awareness, [this.doc.clientID], "destroy");
    this.destroyed = true; this.disconnect();
    this.doc.off("update", this.onDocUpdate); this.awareness.off("update", this.onAwareness);
    if (typeof window !== "undefined") window.removeEventListener("beforeunload", this.onUnload);
    this.handlers.clear();
  }
}
