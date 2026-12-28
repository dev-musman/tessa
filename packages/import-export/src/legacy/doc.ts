import { ReportBuilder, ConversionError, LIMITS, type ConversionReport } from "../common";
import { readCfb } from "./cfb";

/**
 * Legacy Word (.doc, Word 97–2003 "WordDocument" binary) import.
 * Reads the text (piece table, ANSI + Unicode), character formatting (bold/italic/underline/strike/colour/highlight/size/font/super-subscript),
 * paragraph formatting (alignment, indent), heading and list styles, real bullet/numbered lists with nesting, tables (merged cells, widths, borders,
 * shading), hyperlink fields, hidden text and tracked-change deletions. Images, text boxes, footnotes, headers/footers, comments and fields other
 * than links are NOT imported — the report lists each of them. Word 6/95 files and encrypted files are rejected with a clear message.
 */

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const ICO = [null, "#000000", "#0000ff", "#00ffff", "#00ff00", "#ff00ff", "#ff0000", "#ffff00", "#ffffff", "#000080", "#008080", "#008000", "#800080", "#800000", "#808000", "#808080", "#c0c0c0"];
const SAFE_LINK = /^(https?:|mailto:|tel:|#)/i;

type Sprm = { op: number; data: Uint8Array };
function* sprms(g: Uint8Array): Generator<Sprm> {
  let i = 0;
  while (i + 2 <= g.length) {
    const op = g[i] | (g[i + 1] << 8); const spra = op >> 13; i += 2; let n: number;
    switch (spra) {
      case 0: case 1: n = 1; break; case 2: case 4: case 5: n = 2; break; case 3: n = 4; break; case 7: n = 3; break;
      default: // variable
        if (op === 0xd608) { if (i + 2 > g.length) return; n = (g[i] | (g[i + 1] << 8)) + 1; } else { if (i >= g.length) return; n = g[i] + 1; }
    }
    if (i + n > g.length) return;
    yield { op, data: g.subarray(i, i + n) }; i += n;
  }
}

type RunProps = { b?: boolean; i?: boolean; u?: boolean; s?: boolean; color?: string; bg?: string; hps?: number; ftc?: number; sup?: number; vanish?: boolean; del?: boolean; special?: boolean; pic?: boolean; smallcaps?: boolean; caps?: boolean };
const toggle = (v: number) => v === 1 || v === 0x81;
function runProps(g: Uint8Array): RunProps {
  const p: RunProps = {};
  for (const { op, data: d } of sprms(g)) {
    switch (op) {
      case 0x0835: p.b = toggle(d[0]); break; case 0x0836: p.i = toggle(d[0]); break; case 0x0837: case 0x2a53: p.s = p.s || toggle(d[0]); break;
      case 0x083a: p.smallcaps = toggle(d[0]); break; case 0x083b: p.caps = toggle(d[0]); break;
      case 0x083c: case 0x0802: case 0x0818: p.vanish = toggle(d[0]) || p.vanish; break;
      case 0x0800: p.del = !!d[0]; break;
      case 0x2a3e: p.u = d[0] !== 0; break;
      case 0x2a42: p.color = ICO[d[0]] ?? undefined; break;
      case 0x6870: p.color = d[3] === 0xff ? undefined : "#" + [d[0], d[1], d[2]].map((x) => x.toString(16).padStart(2, "0")).join(""); break;
      case 0x2a0c: p.bg = ICO[d[0]] ?? undefined; break;
      case 0x4a43: p.hps = d[0] | (d[1] << 8); break;
      case 0x4a4f: p.ftc = d[0] | (d[1] << 8); break;
      case 0x2a48: p.sup = d[0]; break;
      case 0x0855: p.special = !!d[0]; break;
      case 0x6a03: p.pic = true; break;
    }
  }
  return p;
}

type ParaProps = { istd: number; inTable: boolean; ttp: boolean; jc: number; left: number; ilvl: number; ilfo: number; itap: number; tdef?: Tdef; borders?: Brc[]; shds: (string | null)[]; cellShd: Map<number, string | null> };
type Brc = { w: number; type: number; color: string | null };
type Tc = { horz: number; vert: number; valign: number; brc: Brc[] }; // brc: top,left,bottom,right
type Tdef = { centers: number[]; tcs: Tc[] };
const brcOf = (d: Uint8Array, o: number): Brc => ({ w: d[o], type: d[o + 1], color: ICO[d[o + 2]] ?? null });
const hasBrc = (b: Brc | undefined) => !!b && b.type !== 0 && b.type !== 0xff && b.w !== 0 && b.w !== 0xff;
const shdColor = (v: number): string | null => { const fore = v & 31, back = (v >> 5) & 31, pat = (v >> 10) & 63; if (pat === 0) return ICO[back] && back !== 0 ? ICO[back] : null; if (pat === 1) return ICO[fore] ?? null; return null; };

function paraProps(g: Uint8Array): ParaProps {
  const p: ParaProps = { istd: g.length >= 2 ? g[0] | (g[1] << 8) : 0, inTable: false, ttp: false, jc: 0, left: 0, ilvl: 0, ilfo: 0, itap: 0, shds: [], cellShd: new Map() };
  for (const { op, data: d } of sprms(g.subarray(2))) {
    switch (op) {
      case 0x2416: p.inTable = !!d[0]; break; case 0x2417: p.ttp = !!d[0]; break;
      case 0x2461: case 0x2403: p.jc = d[0]; break;
      case 0x845e: case 0x840f: p.left = new DataView(d.buffer, d.byteOffset, 2).getInt16(0, true); break;
      case 0x260a: p.ilvl = d[0]; break; case 0x460b: p.ilfo = d[0] | (d[1] << 8); break;
      case 0x6649: p.itap = d[0]; break;
      case 0xd609: { const n = d[0]; for (let k = 0; k + 1 < n; k += 2) p.shds.push(shdColor(d[1 + k] | (d[2 + k] << 8))); break; }
      case 0x7627: { const a = d[0], b = d[1], c = shdColor(d[2] | (d[3] << 8)); for (let k = a; k < b && k < 64; k++) p.cellShd.set(k, c); break; }
      case 0xd605: { if (d[0] >= 24) p.borders = [0, 1, 2, 3, 4, 5].map((k) => brcOf(d, 1 + k * 4)); break; }
      case 0xd608: {
        const n = d[2]; if (3 + (n + 1) * 2 + n * 20 > d.length + 0 && d.length < 3 + (n + 1) * 2) break;
        const dv = new DataView(d.buffer, d.byteOffset, d.byteLength); const centers: number[] = [];
        for (let k = 0; k <= n; k++) centers.push(dv.getInt16(3 + k * 2, true));
        const tcs: Tc[] = []; const base = 3 + (n + 1) * 2;
        for (let k = 0; k < n; k++) { const o = base + k * 20; if (o + 20 > d.length) { tcs.push({ horz: 0, vert: 0, valign: 0, brc: [] }); continue; } const f = dv.getUint16(o, true); tcs.push({ horz: f & 3, vert: (f >> 5) & 3, valign: (f >> 7) & 3, brc: [brcOf(d, o + 4), brcOf(d, o + 8), brcOf(d, o + 12), brcOf(d, o + 16)] }); }
        p.tdef = { centers, tcs }; break;
      }
    }
  }
  return p;
}

type Fkp = { from: number; to: number; g: Uint8Array };
type Lvl = { nfc: number; start: number };

export type DocImportOptions = { maxChars?: number };

/** Never throws anything but ConversionError: a damaged or hostile file must not surface as a RangeError/TypeError. */
export function docToHtml(input: ArrayBuffer | Uint8Array, opts: DocImportOptions = {}): { html: string; report: ConversionReport } {
  try { return docToHtmlImpl(input, opts); } catch (e) { if (e instanceof ConversionError) throw e; throw new ConversionError("INVALID_FILE", "The Word document is damaged or uses features this importer cannot read", e); }
}
function docToHtmlImpl(input: ArrayBuffer | Uint8Array, opts: DocImportOptions): { html: string; report: ConversionReport } {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length > LIMITS.maxInputBytes) throw new ConversionError("FILE_TOO_LARGE", "File is larger than 50 MB");
  const rb = new ReportBuilder("doc", "import");
  const cfb = readCfb(bytes);
  const wd = cfb.read("WordDocument"); if (!wd || wd.length < 0x1a2) throw new ConversionError("INVALID_FILE", "This OLE file does not contain a Word document");
  const dv = new DataView(wd.buffer, wd.byteOffset, wd.byteLength);
  const wIdent = dv.getUint16(0, true), nFib = dv.getUint16(2, true), flags = dv.getUint16(0x0a, true);
  if (wIdent !== 0xa5ec && wIdent !== 0xa5dc) throw new ConversionError("INVALID_FILE", "The WordDocument stream is not a Word document");
  if (wIdent === 0xa5dc || nFib < 0xc1) throw new ConversionError("UNSUPPORTED", "This is a Word 6/95 document, which is not supported. Open it in Word and save it as .docx first.");
  if (flags & 0x100) throw new ConversionError("INVALID_FILE", "The document is password-protected (encrypted); remove the password in Word and try again");
  const tbl = cfb.read(flags & 0x200 ? "1Table" : "0Table"); if (!tbl) throw new ConversionError("INVALID_FILE", "The document's table stream is missing");
  const tdv = new DataView(tbl.buffer, tbl.byteOffset, tbl.byteLength);

  const csw = dv.getUint16(0x20, true), lwAt = 0x22 + csw * 2 + 2; const cslw = dv.getUint16(lwAt - 2, true);
  const lw = (i: number) => dv.getUint32(lwAt + i * 4, true);
  const fcAt = lwAt + cslw * 4 + 2; const nPairs = dv.getUint16(fcAt - 2, true);
  const fcLcb = (i: number): [number, number] => { if (i >= nPairs) return [0, 0]; const fc = dv.getUint32(fcAt + i * 8, true), lcb = dv.getUint32(fcAt + i * 8 + 4, true); return fc + lcb > tbl.length ? [0, 0] : [fc, lcb]; }; // a table that points outside its stream is treated as absent
  const ccpText = lw(3);
  const maxChars = opts.maxChars ?? 10_000_000; if (ccpText > wd.length) throw new ConversionError("INVALID_FILE", "The document's text length is larger than the file"); if (ccpText > maxChars) throw new ConversionError("LIMIT_EXCEEDED", "The document is too large to import");
  const extra = (lw(4) ? 1 : 0) + (lw(5) ? 1 : 0) + (lw(7) ? 1 : 0) + (lw(8) ? 1 : 0) + (lw(9) ? 1 : 0);
  if (lw(4)) rb.add("footnotes", "Footnotes were not imported");
  if (lw(5)) rb.add("headers-footers", "Headers, footers and the footnote separators were not imported", "info");
  if (lw(7)) rb.add("comments", "Comments were not imported");
  if (lw(8)) rb.add("endnotes", "Endnotes were not imported");
  if (lw(9) || lw(10)) rb.add("text-boxes", "Text boxes and shapes were not imported");
  void extra;

  // ---- piece table (Clx) ----
  const [fcClx, lcbClx] = fcLcb(33); const pieces: { cp0: number; cp1: number; fc: number; wide: boolean }[] = [];
  { let p = fcClx; const end = fcClx + lcbClx;
    while (p < end && tbl[p] === 1) p += 3 + tdv.getUint16(p + 1, true);
    if (tbl[p] !== 2) throw new ConversionError("INVALID_FILE", "The document's text index (piece table) is missing or damaged");
    const lcb = tdv.getUint32(p + 1, true); p += 5; const n = Math.floor((lcb - 4) / 12);
    for (let k = 0; k < n; k++) {
      const cp0 = tdv.getUint32(p + k * 4, true), cp1 = tdv.getUint32(p + (k + 1) * 4, true), pcd = p + (n + 1) * 4 + k * 8; const raw = tdv.getUint32(pcd + 2, true);
      const comp = !!(raw & 0x40000000); pieces.push({ cp0, cp1, fc: comp ? (raw & 0x3fffffff) / 2 : raw & 0x3fffffff, wide: !comp });
    }
  }
  const dec1252 = new TextDecoder("windows-1252");
  const chars: string[] = new Array(ccpText); const fcs = new Float64Array(ccpText);
  for (const pc of pieces) {
    for (let cp = pc.cp0; cp < pc.cp1 && cp < ccpText; cp++) {
      const off = pc.fc + (cp - pc.cp0) * (pc.wide ? 2 : 1); if (off + (pc.wide ? 2 : 1) > wd.length) { chars[cp] = ""; fcs[cp] = off; continue; }
      chars[cp] = pc.wide ? String.fromCharCode(dv.getUint16(off, true)) : dec1252.decode(wd.subarray(off, off + 1)); fcs[cp] = off;
    }
  }

  // ---- FKP tables for character / paragraph properties ----
  const readPlc = (idx: number, kind: "chp" | "pap"): Fkp[] => {
    const [fc, lcb] = fcLcb(idx); const out: Fkp[] = []; if (!lcb) return out;
    const n = Math.floor((lcb - 4) / 8);
    for (let k = 0; k < n; k++) {
      const pn = tdv.getUint32(fc + (n + 1) * 4 + k * 4, true) & 0x3fffff; const pg = pn * 512; if (pg + 512 > wd.length) continue;
      const crun = wd[pg + 511];
      for (let r = 0; r < crun; r++) {
        const from = dv.getUint32(pg + r * 4, true), to = dv.getUint32(pg + (r + 1) * 4, true);
        if (kind === "chp") { const b = wd[pg + (crun + 1) * 4 + r]; if (!b) { out.push({ from, to, g: new Uint8Array(0) }); continue; } const o = pg + b * 2; const cb = wd[o]; out.push({ from, to, g: wd.subarray(o + 1, o + 1 + cb) }); }
        else {
          const b = wd[pg + (crun + 1) * 4 + r * 13]; if (!b) { out.push({ from, to, g: new Uint8Array(2) }); continue; } const o = pg + b * 2; let cb = wd[o]; let start = o + 1;
          if (cb === 0) { cb = wd[o + 1]; start = o + 2; out.push({ from, to, g: wd.subarray(start, start + cb * 2) }); } else out.push({ from, to, g: wd.subarray(start, start + cb * 2 - 1) });
        }
      }
    }
    return out.sort((a, b) => a.from - b.from);
  };
  const chp = readPlc(12, "chp"), pap = readPlc(13, "pap");
  const find = (a: Fkp[], fc: number): Fkp | null => { let lo = 0, hi = a.length - 1; while (lo <= hi) { const m = (lo + hi) >> 1; if (fc < a[m].from) hi = m - 1; else if (fc >= a[m].to) lo = m + 1; else return a[m]; } return null; };
  const chpCache = new Map<Fkp, RunProps>(); const runAt = (fc: number): RunProps => { const f = find(chp, fc); if (!f) return {}; let r = chpCache.get(f); if (!r) { r = runProps(f.g); chpCache.set(f, r); } return r; };

  // ---- style names ----
  const styleNames: string[] = [];
  try {
    const [fc, lcb] = fcLcb(1);
    if (lcb) { const cbStshi = tdv.getUint16(fc, true); const cstd = tdv.getUint16(fc + 2, true), cbBase = tdv.getUint16(fc + 4, true); let p = fc + 2 + cbStshi;
      for (let i = 0; i < cstd && p + 2 <= fc + lcb; i++) { const cb = tdv.getUint16(p, true); p += 2; if (cb >= cbBase + 2) { const nameAt = p + cbBase; const cch = tdv.getUint16(nameAt, true); let nm = ""; for (let k = 0; k < cch && k < 64; k++) nm += String.fromCharCode(tdv.getUint16(nameAt + 2 + k * 2, true)); styleNames[i] = nm; } p += cb + (cb & 1 ? 1 : 0); } }
  } catch { rb.add("styles-unreadable", "The style sheet could not be read; heading and list styles may be missing", "info"); }

  // ---- fonts ----
  const fontNames: string[] = [];
  try {
    const [fc, lcb] = fcLcb(15);
    if (lcb) { const n = tdv.getUint16(fc, true); let p = fc + 4; for (let i = 0; i < n && p < fc + lcb; i++) { const cb = tbl[p] + 1; let nm = ""; for (let k = 40; p + k + 1 < p + cb; k += 2) { const c = tdv.getUint16(p + k, true); if (!c) break; nm += String.fromCharCode(c); } fontNames[i] = nm; p += cb; } }
  } catch { /* fonts are cosmetic */ }

  // ---- lists ----
  const lstById = new Map<number, Lvl[]>(); const lfoLsid: number[] = []; const lfoOverride = new Map<string, Lvl>();
  try {
    const [fc, lcb] = fcLcb(73);
    if (lcb) {
      const n = tdv.getUint16(fc, true); let p = fc + 2 + n * 28; const ids: { id: number; simple: boolean }[] = [];
      for (let k = 0; k < n; k++) ids.push({ id: tdv.getUint32(fc + 2 + k * 28, true), simple: !!(tbl[fc + 2 + k * 28 + 26] & 1) });
      const readLvl = (): Lvl => { const nfc = tbl[p + 4], start = tdv.getUint32(p, true); const cbX = tbl[p + 24], cbP = tbl[p + 25]; p += 28 + cbP + cbX; const cch = tdv.getUint16(p, true); p += 2 + cch * 2; return { nfc, start }; };
      for (const l of ids) { const lv: Lvl[] = []; for (let k = 0; k < (l.simple ? 1 : 9); k++) lv.push(readLvl()); lstById.set(l.id, lv); }
    }
    const [fl, ll] = fcLcb(74);
    if (ll) {
      const n = Math.min(tdv.getUint32(fl, true), 4096); let p = fl + 4; for (let k = 0; k < n; k++) lfoLsid.push(tdv.getUint32(p + k * 16, true));
      const lfoBase = p; const cLvl = (k: number) => tbl[lfoBase + k * 16 + 12]; p += n * 16;
      try { for (let k = 0; k < n; k++) { p += 4; for (let j = 0; j < cLvl(k) - 0 && j < 9; j++) { const start = tdv.getUint32(p, true), f = tdv.getUint32(p + 4, true); p += 8; if (f & 0x20) { const nfc = tbl[p + 4]; const cbX = tbl[p + 24], cbP = tbl[p + 25]; p += 28 + cbP + cbX; const cch = tdv.getUint16(p, true); p += 2 + cch * 2; lfoOverride.set(`${k + 1}:${f & 15}`, { nfc, start }); } else if (f & 0x10) lfoOverride.set(`${k + 1}:${f & 15}`, { nfc: -1, start }); } } } catch { /* overrides are optional */ }
    }
  } catch { rb.add("lists-unreadable", "List definitions could not be read; list items may appear as plain paragraphs", "info"); }
  const lvlOf = (ilfo: number, ilvl: number): Lvl | null => {
    const ov = lfoOverride.get(`${ilfo}:${ilvl}`); const lv = lstById.get(lfoLsid[ilfo - 1])?.[Math.min(ilvl, (lstById.get(lfoLsid[ilfo - 1])?.length ?? 1) - 1)] ?? null;
    if (ov && ov.nfc >= 0) return ov; if (ov && lv) return { nfc: lv.nfc, start: ov.start }; return lv;
  };

  // ---- baseline run formatting (most common size/font = body text, so it is not repeated on every run) ----
  const sizeCount = new Map<number, number>(), fontCount = new Map<number, number>();
  for (let cp = 0; cp < ccpText; cp += 7) { const r = runAt(fcs[cp]); const hk = r.hps ?? -1, fk = r.ftc ?? -1; sizeCount.set(hk, (sizeCount.get(hk) ?? 0) + 1); fontCount.set(fk, (fontCount.get(fk) ?? 0) + 1); }
  const mode = (m: Map<number, number>) => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  // -1 = "no direct size/font" (the style decides). When that wins, every explicit size/font is real formatting and is kept.
  const baseHps = mode(sizeCount) === -1 ? undefined : mode(sizeCount), baseFtc = mode(fontCount) === -1 ? undefined : mode(fontCount);

  // ---- walk text ----
  type Seg = { text: string; r: RunProps; link?: string };
  type Unit = { html: string; kind: string; ilvl: number; ordered: boolean; start: number; style: string; empty: boolean };
  const fields: { instr: string; state: "instr" | "result"; link?: string }[] = [];
  const fieldsOther = new Set<string>(); let images = 0, drawings = 0, footRefs = 0, hiddenRuns = 0, deletions = 0, caps = 0, pageBreaks = 0;
  const segsHtml = (segs: Seg[]) => segs.map((s) => {
    let h = esc(s.text);
    const fs: string[] = []; const r = s.r;
    if (r.color) fs.push(`color:${r.color}`); if (r.bg) fs.push(`background-color:${r.bg}`);
    if (r.hps && r.hps !== baseHps) fs.push(`font-size:${+(r.hps / 2 * 4 / 3).toFixed(2)}px`);
    if (r.ftc !== undefined && r.ftc !== baseFtc && fontNames[r.ftc]) fs.push(`font-family:'${fontNames[r.ftc].replace(/['"]/g, "")}'`);
    if (fs.length) h = `<span style="${fs.join(";")}">${h}</span>`;
    if (r.sup === 1) h = `<sup>${h}</sup>`; else if (r.sup === 2) h = `<sub>${h}</sub>`;
    if (r.s) h = `<s>${h}</s>`; if (r.u) h = `<u>${h}</u>`; if (r.i) h = `<em>${h}</em>`; if (r.b) h = `<strong>${h}</strong>`;
    if (s.link && SAFE_LINK.test(s.link)) h = `<a href="${esc(s.link)}">${h}</a>`;
    return h;
  }).join("");
  const inline = (a: number, b: number): string => {
    const segs: Seg[] = []; const push = (t: string, r: RunProps) => { if (!t) return; const link = fields.find((f) => f.state === "result" && f.link)?.link; const last = segs[segs.length - 1]; if (last && last.r === r && last.link === link) last.text += t; else segs.push({ text: t, r, link }); };
    for (let cp = a; cp < b; cp++) {
      const c = chars[cp]; if (c === undefined) continue; const code = c.charCodeAt(0); const r = runAt(fcs[cp]);
      if (code === 0x13) { fields.push({ instr: "", state: "instr" }); continue; }
      if (code === 0x14) { const f = fields[fields.length - 1]; if (f) { f.state = "result"; const m = f.instr.match(/^\s*HYPERLINK\s+(?:\\[a-z]\s+)*(?:"([^"]*)"|(\S+))(?:\s+\\l\s+"([^"]*)")?/i); if (m) f.link = (m[1] ?? m[2]) ? (m[1] ?? m[2]) + (m[3] ? "#" + m[3] : "") : m[3] ? "#" + m[3] : undefined; else if (/^\s*HYPERLINK\s+\\l\s+"([^"]*)"/i.test(f.instr)) f.link = "#" + f.instr.match(/\\l\s+"([^"]*)"/i)![1]; else { const nm = f.instr.trim().split(/\s+/)[0]?.toUpperCase(); if (nm) fieldsOther.add(nm); } } continue; }
      if (code === 0x15) { fields.pop(); continue; }
      const inInstr = fields.length && fields[fields.length - 1].state === "instr";
      if (inInstr) { fields[fields.length - 1].instr += c; continue; }
      if (r.vanish) { hiddenRuns++; continue; } if (r.del) { deletions++; continue; }
      if (code === 1 || (r.special && r.pic)) { images++; continue; } if (code === 8) { drawings++; continue; }
      if (code === 2) { footRefs++; continue; } if (code === 5) continue;
      if (code === 0x0b) { segs.push({ text: "\u0000BR\u0000", r: {} }); continue; }
      if (code === 9) { push(" ", r); continue; }
      if (code === 0x1e) { push("-", r); continue; } if (code === 0x1f || code === 0x0e) continue;
      if (code < 0x20) continue;
      if (r.caps || r.smallcaps) caps++;
      push(c, r);
    }
    return segsHtml(segs).replace(/\u0000BR\u0000/g, "<br>");
  };
  // line breaks travel as a sentinel (it survives esc()) and become <br> in inline()

  const styleKind = (istd: number): { kind: string; list?: "ul" | "ol" } => {
    const nm = (styleNames[istd] ?? "").toLowerCase(); let m: RegExpMatchArray | null;
    if ((m = nm.match(/^heading\s*(\d)$/))) return { kind: "h" + Math.min(6, +m[1]) };
    if (nm === "title") return { kind: "h1" }; if (nm === "subtitle") return { kind: "h2" };
    if (/^list bullet/.test(nm)) return { kind: "li", list: "ul" }; if (/^list number/.test(nm)) return { kind: "li", list: "ol" };
    return { kind: "p" };
  };
  const css = (pp: ParaProps, isList: boolean) => { const st: string[] = []; const al = ["", "center", "right", "justify"][pp.jc]; if (al) st.push(`text-align:${al}`); if (!isList && pp.left > 0) st.push(`margin-left:${Math.round(pp.left / 15)}px`); return st.join(";"); };
  const ppAt = (fc: number): ParaProps => { const f = find(pap, fc); return f ? paraProps(f.g) : paraProps(new Uint8Array(2)); };

  type Cell = { units: Unit[]; w: number };
  type Row = { cells: Cell[]; tdef?: Tdef; borders?: Brc[]; shds: (string | null)[]; cellShd: Map<number, string | null> };
  const body: string[] = []; let units: Unit[] = []; let rows: Row[] = []; let curCell: Unit[] = []; let curCells: Cell[] = [];
  let nestedFlat = 0, tables = 0;

  const renderUnits = (us: Unit[]): string => {
    let out = ""; let i = 0;
    while (i < us.length) {
      const u = us[i];
      if (u.kind !== "li") { out += u.kind === "p" ? `<p${u.style ? ` style="${u.style}"` : ""}>${u.html || ""}</p>` : `<${u.kind}${u.style ? ` style="${u.style}"` : ""}>${u.html || ""}</${u.kind}>`; i++; continue; }
      let j = i; while (j < us.length && us[j].kind === "li") j++;
      out += renderList(us.slice(i, j)); i = j;
    }
    return out;
  };
  const renderList = (items: Unit[]): string => {
    let pos = 0; let prev = -1;
    const lv = items.map((u) => { const l = Math.max(0, Math.min(u.ilvl, prev + 1)); prev = l; return l; });
    const build = (level: number): string => {
      const first = items[pos]; const tag = first.ordered ? "ol" : "ul"; let out = `<${tag}${first.ordered && first.start > 1 ? ` start="${first.start}"` : ""}>`;
      while (pos < items.length && lv[pos] >= level) {
        if (lv[pos] > level) { out = out.replace(/<\/li>$/, "") + build(level + 1) + "</li>"; continue; }
        const u = items[pos]; pos++;
        out += `<li>${u.html || ""}`; if (pos < items.length && lv[pos] > level) { out += build(level + 1); } out += "</li>";
      }
      return out + `</${tag}>`;
    };
    let out = ""; while (pos < items.length) out += build(0); return out;
  };
  const px = (tw: number) => Math.max(1, Math.round(tw / 15));
  const cssBrc = (b: Brc | undefined) => { if (!hasBrc(b)) return null; const w = Math.max(1, Math.round(b!.w / 6)); return `${w}px ${b!.type === 3 ? "double" : "solid"} ${b!.color ?? "#000000"}`; };
  const flushTable = () => {
    if (!rows.length) return; tables++;
    // Word stores every row with its own column edges (a "merged" cell is just a wider cell), so build one grid from all edges and derive colspan from it.
    const all: number[] = []; for (const r of rows) for (const e of r.tdef?.centers ?? []) all.push(e);
    all.sort((x, y) => x - y); const edges: number[] = []; for (const e of all) if (!edges.length || e - edges[edges.length - 1] > 4) edges.push(e);
    const gi = (v: number) => { let bi = 0, bd = Infinity; edges.forEach((e, i) => { const d = Math.abs(e - v); if (d < bd) { bd = d; bi = i; } }); return bi; };
    type D = { c: Cell; tc?: Tc; l: number; r: number; skip: boolean };
    const descs: D[][] = rows.map((row) => {
      const td = row.tdef; const out: D[] = [];
      row.cells.forEach((c, k) => {
        const tc = td?.tcs[k]; const l = td ? td.centers[k] : k * 1000; let cs = 1;
        if (tc && tc.horz === 1) while (td!.tcs[k + cs]?.horz === 2) cs++;
        out.push({ c, tc, l, r: td ? td.centers[k + cs] ?? l : (k + cs) * 1000, skip: !!tc && tc.horz === 2 });
      });
      return out;
    });
    let out = `<table style="border-collapse:collapse"><tbody>`;
    for (let ri = 0; ri < rows.length; ri++) {
      const row = rows[ri]; out += "<tr>";
      descs[ri].forEach((d, k) => {
        const tc = d.tc; if (d.skip || (tc && tc.vert === 2)) return;
        const span = edges.length ? Math.max(1, gi(d.r) - gi(d.l)) : 1;
        let rs = 1; if (tc && tc.vert === 1) { for (let q = ri + 1; q < rows.length; q++) { const nx = descs[q].find((x) => Math.abs(x.l - d.l) <= 4); if (nx?.tc && nx.tc.vert === 2) rs++; else break; } }
        const st: string[] = []; const w = d.r - d.l; if (w > 0) st.push(`width:${px(w)}px`);
        const shd = row.cellShd.has(k) ? row.cellShd.get(k) : row.shds[k]; if (shd) st.push(`background-color:${shd}`);
        if (tc) { if (tc.valign === 1) st.push("vertical-align:middle"); else if (tc.valign === 2) st.push("vertical-align:bottom"); }
        const tb = row.borders; const lastCol = d.r >= (edges[edges.length - 1] ?? 0) - 4, lastRow = ri + rs >= rows.length, firstCol = d.l <= (edges[0] ?? 0) + 4;
        const sides: [string, Brc | undefined, Brc | undefined][] = [
          ["top", tc?.brc[0], ri === 0 ? tb?.[0] : tb?.[4]], ["left", tc?.brc[1], firstCol ? tb?.[1] : tb?.[5]], ["bottom", tc?.brc[2], lastRow ? tb?.[2] : tb?.[4]], ["right", tc?.brc[3], lastCol ? tb?.[3] : tb?.[5]]];
        for (const [side, own, dflt] of sides) { const v = cssBrc(hasBrc(own) ? own : dflt); if (v) st.push(`border-${side}:${v}`); }
        out += `<td${span > 1 ? ` colspan="${span}"` : ""}${rs > 1 ? ` rowspan="${rs}"` : ""}${st.length ? ` style="${st.join(";")}"` : ""}>${renderUnits(d.c.units) || "<p></p>"}</td>`;
      });
      out += "</tr>";
    }
    body.push(out + "</tbody></table>"); rows = [];
  };
  const flushUnits = () => { if (units.length) { body.push(renderUnits(units)); units = []; } };

  let start = 0;
  for (let cp = 0; cp < ccpText; cp++) {
    const c = chars[cp]; if (c === undefined) continue; const code = c.charCodeAt(0);
    if (code !== 0x0d && code !== 0x07 && code !== 0x0c) continue; // paragraph / cell / section-or-page break
    const pp = ppAt(fcs[cp]);
    // classify the paragraph
    const sk = styleKind(pp.istd); let kind = sk.kind, ordered = false, st = 1, ilvl = 0;
    if (pp.ilfo > 0 && pp.ilfo < 0xf800) { const lv = lvlOf(pp.ilfo, pp.ilvl); if (lv && lv.nfc !== 0xff) { kind = "li"; ordered = lv.nfc !== 23; st = lv.start || 1; ilvl = Math.min(pp.ilvl, 8); } } else if (sk.list) { kind = "li"; ordered = sk.list === "ol"; }
    const html = inline(start, cp);
    const u: Unit = { html, kind, ilvl, ordered, start: st, style: css(pp, kind === "li"), empty: !html };
    if (pp.ttp && code === 0x07) { // end of row
      if (pp.itap > 1) { nestedFlat++; start = cp + 1; continue; }
      rows.push({ cells: curCells, tdef: pp.tdef, borders: pp.borders, shds: pp.shds, cellShd: pp.cellShd }); curCells = []; curCell = []; start = cp + 1; continue;
    }
    if (pp.inTable) {
      if (units.length) flushUnits();
      if (pp.itap > 1) { nestedFlat++; curCell.push(u); }
      else if (code === 0x07) { curCell.push(u); curCells.push({ units: curCell, w: 0 }); curCell = []; } else curCell.push(u);
    } else {
      if (rows.length) flushTable(); if (curCell.length) { curCell = []; }
      if (code === 0x0c) pageBreaks++;
      if (!(u.empty && code === 0x0c)) units.push(u);
    }
    start = cp + 1;
  }
  if (start < ccpText) { const html = inline(start, ccpText); if (html) units.push({ html, kind: "p", ilvl: 0, ordered: false, start: 1, style: "", empty: false }); }
  if (rows.length) flushTable(); flushUnits();
  // tables were pushed to `body` as they were flushed, but plain paragraphs must keep their position: re-order is not needed because flushUnits runs before each table starts.

  if (images) rb.add("images", `${images} image(s) were not imported`);
  if (drawings) rb.add("drawings", `${drawings} drawing(s)/shape(s) were not imported`);
  if (footRefs) rb.add("footnote-refs", `${footRefs} footnote/endnote reference mark(s) were removed along with the notes`, "info");
  if (hiddenRuns) rb.add("hidden-text", "Hidden text was not imported", "info");
  if (deletions) rb.add("tracked-changes", "Tracked changes were accepted: text deleted with change tracking is not included", "info");
  if (caps) rb.add("caps", "All-caps / small-caps formatting was not applied (the text itself is unchanged)", "info");
  if (pageBreaks) rb.add("page-breaks", "Page and section breaks were not imported", "info");
  if (nestedFlat) rb.add("nested-tables", "Nested tables were flattened into their parent cell", "info");
  if (fieldsOther.size) rb.add("fields", `Fields other than links (${[...fieldsOther].slice(0, 6).join(", ")}) were imported as their last displayed text`, "info");
  rb.count("paragraphs", body.length); rb.count("tables", tables);
  rb.add("doc-layout", "Page layout, columns, styles and themes are not imported; only content and direct formatting", "info");
  const html = body.join("");
  return { html: html || "<p></p>", report: rb.build() };
}
