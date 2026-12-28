import { ConversionError } from "../common";

/**
 * Minimal, defensive reader for the Compound File Binary format ("OLE2", MS-CFB) that legacy .doc/.xls files live in.
 * Read-only. Every loop is bounded by the file size so a malformed or hostile file cannot hang or exhaust memory.
 */
export type CfbEntry = { name: string; type: "storage" | "stream" | "root"; size: number; start: number };
export type Cfb = { entries: CfbEntry[]; has(name: string): boolean; read(name: string): Uint8Array | null };

export const CFB_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
export const isCfb = (b: Uint8Array) => b.length >= 512 && CFB_MAGIC.every((v, i) => b[i] === v);

const ENDOFCHAIN = 0xfffffffe, FREESECT = 0xffffffff;
const bad = (m: string) => new ConversionError("INVALID_FILE", `Not a valid legacy Office file (${m})`);

export function readCfb(b: Uint8Array): Cfb {
  if (!isCfb(b)) throw bad("missing OLE2 signature");
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const shift = dv.getUint16(0x1e, true), miniShift = dv.getUint16(0x20, true);
  if ((shift !== 9 && shift !== 12) || miniShift !== 6) throw bad("unsupported sector size");
  const ss = 1 << shift, mss = 1 << miniShift;
  const nSectors = Math.max(0, Math.floor((b.length - 512) / ss) + (ss === 4096 ? 0 : 0));
  const sectorOff = (n: number) => (n + 1) * ss;
  const sector = (n: number) => { const o = sectorOff(n); if (n < 0 || o + ss > b.length + (ss - 1)) return null; return b.subarray(o, Math.min(o + ss, b.length)); };
  const firstDir = dv.getUint32(0x30, true), miniCutoff = dv.getUint32(0x38, true), firstMiniFat = dv.getUint32(0x3c, true);
  const nMiniFat = dv.getUint32(0x40, true), firstDifat = dv.getUint32(0x44, true), nDifat = dv.getUint32(0x48, true), nFat = dv.getUint32(0x2c, true);
  if (nFat > nSectors + 1) throw bad("FAT larger than file");

  // FAT sector list: first 109 from the header, the rest from the DIFAT chain
  const fatSectors: number[] = [];
  for (let i = 0; i < 109 && fatSectors.length < nFat; i++) { const s = dv.getUint32(0x4c + i * 4, true); if (s !== FREESECT) fatSectors.push(s); }
  let d = firstDifat, guard = 0;
  while (d !== ENDOFCHAIN && d !== FREESECT && fatSectors.length < nFat && guard++ <= nDifat + 1) {
    const sec = sector(d); if (!sec) throw bad("bad DIFAT");
    const sdv = new DataView(sec.buffer, sec.byteOffset, sec.byteLength);
    for (let i = 0; i < ss / 4 - 1 && fatSectors.length < nFat; i++) { const s = sdv.getUint32(i * 4, true); if (s !== FREESECT) fatSectors.push(s); }
    d = sdv.getUint32(ss - 4, true);
  }
  const fat = new Uint32Array(fatSectors.length * (ss / 4));
  fatSectors.forEach((s, i) => { const sec = sector(s); if (!sec) throw bad("bad FAT sector"); const sdv = new DataView(sec.buffer, sec.byteOffset, sec.byteLength); for (let k = 0; k < ss / 4 && k * 4 < sec.length; k++) fat[i * (ss / 4) + k] = sdv.getUint32(k * 4, true); });

  const chain = (start: number, table: Uint32Array, limit: number) => {
    const out: number[] = []; let s = start;
    while (s !== ENDOFCHAIN && s !== FREESECT) { if (s >= table.length || out.length > limit) throw bad("broken sector chain"); out.push(s); s = table[s]; }
    return out;
  };
  const readChain = (start: number, size: number | null): Uint8Array => {
    const secs = chain(start, fat, nSectors + 2); const total = secs.length * ss;
    const out = new Uint8Array(size == null ? total : Math.min(size, total));
    let o = 0; for (const s of secs) { const sec = sector(s); if (!sec) throw bad("sector out of range"); const n = Math.min(sec.length, out.length - o); if (n <= 0) break; out.set(sec.subarray(0, n), o); o += n; }
    return out;
  };

  // directory
  const dir = readChain(firstDir, null); const entries: CfbEntry[] = [];
  const ddv = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);
  for (let o = 0; o + 128 <= dir.length && entries.length < 20000; o += 128) {
    const t = dir[o + 66]; if (t === 0) continue;
    const len = Math.min(ddv.getUint16(o + 64, true), 64); let name = "";
    for (let i = 0; i + 2 <= len - 2; i += 2) name += String.fromCharCode(ddv.getUint16(o + i, true));
    const size = ddv.getUint32(o + 120, true);
    entries.push({ name, type: t === 5 ? "root" : t === 1 ? "storage" : "stream", size, start: ddv.getUint32(o + 116, true) });
  }
  const root = entries.find((e) => e.type === "root"); if (!root) throw bad("no root entry");

  // mini stream
  let miniFat: Uint32Array | null = null, miniStream: Uint8Array | null = null;
  const loadMini = () => {
    if (miniFat) return;
    const mf = nMiniFat ? readChain(firstMiniFat, null) : new Uint8Array(0); const mdv = new DataView(mf.buffer, mf.byteOffset, mf.byteLength);
    miniFat = new Uint32Array(Math.floor(mf.length / 4)); for (let i = 0; i < miniFat.length; i++) miniFat[i] = mdv.getUint32(i * 4, true);
    miniStream = readChain(root.start, root.size);
  };
  const readMini = (start: number, size: number) => {
    loadMini(); const secs = chain(start, miniFat!, Math.floor(miniStream!.length / mss) + 2); const out = new Uint8Array(size); let o = 0;
    for (const s of secs) { const from = s * mss; if (from >= miniStream!.length) throw bad("mini sector out of range"); const n = Math.min(mss, size - o, miniStream!.length - from); if (n <= 0) break; out.set(miniStream!.subarray(from, from + n), o); o += n; }
    return out;
  };

  const byName = new Map<string, CfbEntry>(); for (const e of entries) if (e.type === "stream" && !byName.has(e.name.toLowerCase())) byName.set(e.name.toLowerCase(), e); // stream names are case-insensitive in OLE2
  return {
    entries, has: (n) => byName.has(n.toLowerCase()),
    read(n) {
      const e = byName.get(n.toLowerCase()); if (!e) return null;
      if (e.size > 200 * 1024 * 1024) throw new ConversionError("LIMIT_EXCEEDED", "Stream is too large");
      return e.size < miniCutoff ? readMini(e.start, e.size) : readChain(e.start, e.size);
    },
  };
}
