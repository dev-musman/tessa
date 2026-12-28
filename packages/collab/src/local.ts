import * as Y from "yjs";
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from "y-protocols/awareness";

type Peer = { doc: Y.Doc; awareness: Awareness; online: boolean; offAwareness: () => void; offDoc: () => void };
/**
 * In-process relay between Y.Docs (same page, tests, demos). Mirrors what a server does, including the state exchange on reconnect,
 * so offline edits on both sides merge. Not a network transport.
 */
export class LocalRelay {
  private peers: Peer[] = [];
  add(doc: Y.Doc, awareness: Awareness = new Awareness(doc)) {
    const peer: Peer = { doc, awareness, online: true, offAwareness: () => {}, offDoc: () => {} };
    const onDoc = (update: Uint8Array, origin: unknown) => { if (origin === this || !peer.online) return; for (const o of this.peers) if (o !== peer && o.online) Y.applyUpdate(o.doc, update, this); };
    const onAw = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      if (origin === this || !peer.online) return;
      const u = encodeAwarenessUpdate(awareness, [...added, ...updated, ...removed]);
      for (const o of this.peers) if (o !== peer && o.online) applyAwarenessUpdate(o.awareness, u, this);
    };
    doc.on("update", onDoc); awareness.on("update", onAw);
    peer.offDoc = () => doc.off("update", onDoc); peer.offAwareness = () => awareness.off("update", onAw);
    this.peers.push(peer);
    this.sync(peer);
    return { disconnect: () => this.setOnline(doc, false), reconnect: () => this.setOnline(doc, true), remove: () => this.remove(doc) };
  }
  private sync(p: Peer) {
    for (const o of this.peers) {
      if (o === p || !o.online) continue;
      Y.applyUpdate(o.doc, Y.encodeStateAsUpdate(p.doc, Y.encodeStateVector(o.doc)), this);
      Y.applyUpdate(p.doc, Y.encodeStateAsUpdate(o.doc, Y.encodeStateVector(p.doc)), this);
      const mine = Array.from(p.awareness.getStates().keys()); if (mine.length) applyAwarenessUpdate(o.awareness, encodeAwarenessUpdate(p.awareness, mine), this);
      const theirs = Array.from(o.awareness.getStates().keys()); if (theirs.length) applyAwarenessUpdate(p.awareness, encodeAwarenessUpdate(o.awareness, theirs), this);
    }
  }
  setOnline(doc: Y.Doc, online: boolean) {
    const p = this.peers.find((x) => x.doc === doc); if (!p || p.online === online) return;
    p.online = online;
    if (online) this.sync(p);
    else for (const o of this.peers) if (o !== p) removeAwarenessStates(o.awareness, [doc.clientID], this);
  }
  remove(doc: Y.Doc) { const p = this.peers.find((x) => x.doc === doc); if (!p) return; p.offDoc(); p.offAwareness(); this.peers = this.peers.filter((x) => x !== p); for (const o of this.peers) removeAwarenessStates(o.awareness, [doc.clientID], this); }
}
