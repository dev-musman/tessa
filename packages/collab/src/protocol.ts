import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as awarenessProtocol from "y-protocols/awareness";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";

/** y-websocket compatible framing: [messageType, ...payload]. */
export const MSG_SYNC = 0;
export const MSG_AWARENESS = 1;
const SYNC_STEP1 = 0, SYNC_STEP2 = 1, SYNC_UPDATE = 2;

export function encodeSyncStep1(doc: Y.Doc): Uint8Array {
  const e = encoding.createEncoder(); encoding.writeVarUint(e, MSG_SYNC); syncProtocol.writeSyncStep1(e, doc); return encoding.toUint8Array(e);
}
export function encodeUpdate(update: Uint8Array): Uint8Array {
  const e = encoding.createEncoder(); encoding.writeVarUint(e, MSG_SYNC); syncProtocol.writeUpdate(e, update); return encoding.toUint8Array(e);
}
export function encodeAwareness(awareness: awarenessProtocol.Awareness, clients: number[]): Uint8Array {
  const e = encoding.createEncoder(); encoding.writeVarUint(e, MSG_AWARENESS); encoding.writeVarUint8Array(e, awarenessProtocol.encodeAwarenessUpdate(awareness, clients)); return encoding.toUint8Array(e);
}

export class ProtocolError extends Error { constructor(public code: "BAD_MESSAGE" | "TOO_LARGE", message: string) { super(message); this.name = "ProtocolError"; } }

export type ReadResult = { reply: Uint8Array | null; syncStep2: boolean; wroteDoc: boolean; blocked: boolean };
/**
 * Process one incoming frame. `readOnly` peers can read and send awareness but their document updates are dropped (and reported via `blocked`).
 * Malformed frames throw ProtocolError instead of corrupting state.
 */
export function readMessage(data: Uint8Array, doc: Y.Doc, awareness: awarenessProtocol.Awareness, origin: unknown, opts: { readOnly?: boolean; maxUpdateBytes?: number } = {}): ReadResult {
  const res: ReadResult = { reply: null, syncStep2: false, wroteDoc: false, blocked: false };
  try {
    const dec = decoding.createDecoder(data); const enc = encoding.createEncoder();
    const type = decoding.readVarUint(dec);
    if (type === MSG_SYNC) {
      encoding.writeVarUint(enc, MSG_SYNC);
      const st = decoding.readVarUint(dec);
      if (st === SYNC_STEP1) syncProtocol.readSyncStep1(dec, enc, doc);
      else if (st === SYNC_STEP2 || st === SYNC_UPDATE) {
        const payload = decoding.readVarUint8Array(dec);
        if (opts.maxUpdateBytes && payload.length > opts.maxUpdateBytes) throw new ProtocolError("TOO_LARGE", "Update exceeds the allowed size");
        if (opts.readOnly) res.blocked = true; else { Y.applyUpdate(doc, payload, origin); res.wroteDoc = true; }
        if (st === SYNC_STEP2) res.syncStep2 = true;
      } else throw new ProtocolError("BAD_MESSAGE", "Unknown sync message type");
      if (encoding.length(enc) > 1) res.reply = encoding.toUint8Array(enc);
    } else if (type === MSG_AWARENESS) {
      awarenessProtocol.applyAwarenessUpdate(awareness, decoding.readVarUint8Array(dec), origin);
    } else throw new ProtocolError("BAD_MESSAGE", `Unknown message type ${type}`);
  } catch (e) {
    if (e instanceof ProtocolError) throw e;
    throw new ProtocolError("BAD_MESSAGE", "Malformed collaboration message");
  }
  return res;
}
