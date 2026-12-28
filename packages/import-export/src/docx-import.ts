import { unzipSync, strFromU8 } from "fflate";
import { ReportBuilder, ConversionError, LIMITS, esc, bytesToDataUrl, SAFE_LINK, type ConversionReport } from "./common";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const WP = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";

export type DocxImportOptions = { win?: Window & typeof globalThis; maxInputBytes?: number };
export type DocxImportResult = { html: string; report: ConversionReport };

type El = Element;
const kids = (e: El | null | undefined): El[] => (e ? Array.from(e.children) : []);
const ln = (e: El) => e.localName;
const child = (e: El | null | undefined, name: string): El | null => kids(e).find((c) => ln(c) === name) ?? null;
const wattr = (e: El | null | undefined, name: string): string | null => (e ? e.getAttributeNS(W, name) ?? e.getAttribute("w:" + name) : null);
const rattr = (e: El, name: string): string | null => e.getAttributeNS(R, name) ?? e.getAttribute("r:" + name);
const on = (e: El | null | undefined) => !!e && !/^(0|false|off)$/i.test(wattr(e, "val") ?? "1");

type RunProps = { b?: boolean; i?: boolean; u?: string; strike?: boolean; sup?: boolean; sub?: boolean; color?: string; highlight?: string; shd?: string; font?: string; size?: number; spacing?: number; caps?: boolean; vanish?: boolean };
type ParaProps = { jc?: string; left?: number; hanging?: number; first?: number; before?: number; after?: number; line?: number; lineRule?: string; shd?: string; bidi?: boolean; numId?: string; ilvl?: number; style?: string; outline?: number };
type Style = { id: string; name: string; type: string; basedOn: string | null; pPr: El | null; rPr: El | null; tblPr: El | null; hasConditional: boolean };

const HIGHLIGHT: Record<string, string> = { yellow: "FFFF00", green: "00FF00", cyan: "00FFFF", magenta: "FF00FF", blue: "0000FF", red: "FF0000", darkBlue: "000080", darkCyan: "008080", darkGreen: "008000", darkMagenta: "800080", darkRed: "800000", darkYellow: "808000", darkGray: "808080", lightGray: "C0C0C0", black: "000000", white: "FFFFFF" };
const NUMFMT: Record<string, string> = { decimal: "decimal", lowerLetter: "lower-alpha", upperLetter: "upper-alpha", lowerRoman: "lower-roman", upperRoman: "upper-roman" };
const HEX = /^[0-9a-f]{6}$/i;

function readRPr(e: El | null, into: RunProps) {
  for (const c of kids(e)) {
    const v = wattr(c, "val");
    switch (ln(c)) {
      case "b": into.b = on(c); break;
      case "i": into.i = on(c); break;
      case "strike": case "dstrike": into.strike = on(c); break;
      case "u": into.u = v && v !== "none" ? v : undefined; break;
      case "vertAlign": into.sup = v === "superscript"; into.sub = v === "subscript"; break;
      case "color": if (v && HEX.test(v)) into.color = v.toUpperCase(); break;
      case "highlight": into.highlight = v && v !== "none" ? HIGHLIGHT[v] : undefined; break;
      case "shd": { const f = wattr(c, "fill"); if (f && HEX.test(f)) into.shd = f.toUpperCase(); break; }
      case "rFonts": { const f = wattr(c, "ascii") ?? wattr(c, "hAnsi"); if (f) into.font = f; break; }
      case "sz": if (v) into.size = parseInt(v, 10) / 2; break;
      case "spacing": if (v) into.spacing = parseInt(v, 10) / 20; break;
      case "caps": into.caps = on(c); break;
      case "vanish": into.vanish = on(c); break;
    }
  }
}
function readPPr(e: El | null, into: ParaProps) {
  const num = (c: El, n: string) => { const v = wattr(c, n); return v == null ? undefined : parseInt(v, 10); };
  for (const c of kids(e)) {
    switch (ln(c)) {
      case "jc": into.jc = wattr(c, "val") ?? undefined; break;
      case "ind": {
        const l = num(c, "left") ?? num(c, "start"); if (l != null) into.left = l;
        if (wattr(c, "hanging") != null) { into.hanging = num(c, "hanging"); into.first = undefined; }
        if (wattr(c, "firstLine") != null) { into.first = num(c, "firstLine"); into.hanging = undefined; }
        break;
      }
      case "spacing":
        if (wattr(c, "before") != null) into.before = num(c, "before");
        if (wattr(c, "after") != null) into.after = num(c, "after");
        if (wattr(c, "line") != null) { into.line = num(c, "line"); into.lineRule = wattr(c, "lineRule") ?? "auto"; }
        break;
      case "shd": { const f = wattr(c, "fill"); if (f && HEX.test(f)) into.shd = f.toUpperCase(); break; }
      case "bidi": into.bidi = on(c); break;
      case "pStyle": into.style = wattr(c, "val") ?? undefined; break;
      case "outlineLvl": { const v = wattr(c, "val"); if (v != null) into.outline = parseInt(v, 10); break; }
      case "numPr": { const n = wattr(child(c, "numId"), "val"); const l = wattr(child(c, "ilvl"), "val"); if (n != null) into.numId = n; if (l != null) into.ilvl = parseInt(l, 10); break; }
    }
  }
}
const defined = <T extends object>(p: T): Partial<T> => Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined)) as Partial<T>;

function parseXml(text: string, win: Window & typeof globalThis, part: string): Document {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new ConversionError("INVALID_FILE", `Part ${part} contains a DOCTYPE/ENTITY declaration, which is refused`);
  const d = new win.DOMParser().parseFromString(text, "application/xml");
  if (d.getElementsByTagName("parsererror").length) throw new ConversionError("INVALID_FILE", `Part ${part} is not well-formed XML`);
  return d;
}

/** Read a .docx and produce sanitisable HTML with inline styles. Never executes or fetches anything; reports what it could not carry over. */
export function importDocxToHtml(input: ArrayBuffer | Uint8Array, opts: DocxImportOptions = {}): DocxImportResult {
  const win = opts.win ?? (window as any);
  const rb = new ReportBuilder("docx", "import");
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const max = opts.maxInputBytes ?? LIMITS.maxInputBytes;
  if (bytes.length > max) throw new ConversionError("FILE_TOO_LARGE", `File is larger than ${max / 1048576} MB`);
  let entries = 0, total = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (f) => {
        if (++entries > LIMITS.maxZipEntries) throw new ConversionError("LIMIT_EXCEEDED", "Archive has too many entries");
        total += f.originalSize;
        if (total > LIMITS.maxUncompressedBytes) throw new ConversionError("LIMIT_EXCEEDED", "Archive expands beyond the allowed size (possible zip bomb)");
        return /^word\/(document|styles|numbering|footnotes|endnotes|comments|header\d*|footer\d*)\.xml$|^word\/_rels\/document\.xml\.rels$|^word\/media\//.test(f.name);
      },
    });
  } catch (e) { if (e instanceof ConversionError) throw e; throw new ConversionError("INVALID_FILE", "Not a valid .docx (zip) file", e); }
  const docXml = files["word/document.xml"];
  if (!docXml) throw new ConversionError("INVALID_FILE", "word/document.xml is missing: this is not a Word document");

  const doc = parseXml(strFromU8(docXml), win, "word/document.xml");
  const rels = new Map<string, { target: string; mode: string | null }>();
  if (files["word/_rels/document.xml.rels"]) {
    for (const r of Array.from(parseXml(strFromU8(files["word/_rels/document.xml.rels"]), win, "rels").getElementsByTagName("Relationship"))) rels.set(r.getAttribute("Id")!, { target: r.getAttribute("Target") ?? "", mode: r.getAttribute("TargetMode") });
  }

  // ---- styles ---------------------------------------------------------------------------------------------
  const styles = new Map<string, Style>();
  let defaultsR: El | null = null, defaultsP: El | null = null, defaultParaStyle: string | null = null;
  if (files["word/styles.xml"]) {
    const root = parseXml(strFromU8(files["word/styles.xml"]), win, "styles.xml").documentElement;
    const dd = child(root, "docDefaults");
    defaultsR = child(child(dd, "rPrDefault"), "rPr"); defaultsP = child(child(dd, "pPrDefault"), "pPr");
    for (const s of kids(root).filter((c) => ln(c) === "style")) {
      const id = wattr(s, "styleId")!; const type = wattr(s, "type") ?? "paragraph";
      styles.set(id, { id, type, name: wattr(child(s, "name"), "val") ?? id, basedOn: wattr(child(s, "basedOn"), "val"), pPr: child(s, "pPr"), rPr: child(s, "rPr"), tblPr: child(s, "tblPr"), hasConditional: !!child(s, "tblStylePr") });
      if (type === "paragraph" && wattr(s, "default") === "1") defaultParaStyle = id;
    }
  }
  const chain = (id: string | null | undefined): Style[] => {
    const out: Style[] = []; const seen = new Set<string>();
    let cur = id ? styles.get(id) : undefined;
    while (cur && !seen.has(cur.id)) { seen.add(cur.id); out.unshift(cur); cur = cur.basedOn ? styles.get(cur.basedOn) : undefined; }
    return out;
  };

  // ---- numbering ------------------------------------------------------------------------------------------
  type Lvl = { fmt: string; start: number };
  const abstracts = new Map<string, Map<number, Lvl>>();
  const nums = new Map<string, { abs: string; start: Map<number, number> }>();
  if (files["word/numbering.xml"]) {
    const nd = parseXml(strFromU8(files["word/numbering.xml"]), win, "numbering.xml").documentElement;
    for (const an of kids(nd).filter((c) => ln(c) === "abstractNum")) {
      const m = new Map<number, Lvl>();
      for (const l of kids(an).filter((c) => ln(c) === "lvl")) m.set(parseInt(wattr(l, "ilvl") ?? "0", 10), { fmt: wattr(child(l, "numFmt"), "val") ?? "decimal", start: parseInt(wattr(child(l, "start"), "val") ?? "1", 10) });
      abstracts.set(wattr(an, "abstractNumId")!, m);
    }
    for (const n of kids(nd).filter((c) => ln(c) === "num")) {
      const ov = new Map<number, number>();
      for (const o of kids(n).filter((c) => ln(c) === "lvlOverride")) { const s = wattr(child(o, "startOverride"), "val"); if (s) ov.set(parseInt(wattr(o, "ilvl") ?? "0", 10), parseInt(s, 10)); }
      nums.set(wattr(n, "numId")!, { abs: wattr(child(n, "abstractNumId"), "val")!, start: ov });
    }
  }

  // the document's own default font/size is the baseline: only differences become inline styles
  const baseRun: RunProps = {};
  readRPr(defaultsR, baseRun);
  for (const s of chain(defaultParaStyle)) { const t: RunProps = {}; readRPr(s.rPr, t); Object.assign(baseRun, defined(t)); }

  let nodeBudget = 2_000_000;
  const tick = () => { if (--nodeBudget < 0) throw new ConversionError("LIMIT_EXCEEDED", "Document is too complex to import"); };
  let imageBytes = 0;
  const imgDataUrl = (relId: string): string | null => {
    const r = rels.get(relId);
    if (!r || r.mode === "External") return null;
    const path = "word/" + r.target.replace(/^\.?\//, "");
    const f = files[path]; if (!f) return null;
    const ext = path.split(".").pop()!.toLowerCase();
    const mime = ({ png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", bmp: "image/bmp", webp: "image/webp" } as Record<string, string>)[ext];
    if (!mime) { rb.add("image-format:" + ext, `Images in .${ext} format (vector/legacy) are not imported`); return null; }
    imageBytes += f.length;
    if (imageBytes > 100 * 1048576) throw new ConversionError("LIMIT_EXCEEDED", "Embedded images exceed 100 MB");
    return bytesToDataUrl(f, mime);
  };
  const px = (tw: number) => +(tw / 15).toFixed(2);

  // ---- runs -----------------------------------------------------------------------------------------------
  function runProps(run: El, pstyle: string | null, isHeading: boolean): RunProps {
    const rp: RunProps = {};
    readRPr(defaultsR, rp);
    for (const s of chain(pstyle)) { const t: RunProps = {}; readRPr(s.rPr, t); if (isHeading) { delete t.size; delete t.b; } Object.assign(rp, defined(t)); }
    for (const s of chain(wattr(child(child(run, "rPr"), "rStyle"), "val"))) { const t: RunProps = {}; readRPr(s.rPr, t); Object.assign(rp, defined(t)); }
    const direct: RunProps = {}; readRPr(child(run, "rPr"), direct);
    Object.assign(rp, defined(direct));
    return rp;
  }
  function wrap(text: string, p: RunProps): string {
    if (p.vanish) { rb.add("hidden-text", "Hidden (vanish) text was skipped", "info"); return ""; }
    let h = esc(text);
    const st: string[] = [];
    if (p.color) st.push(`color:#${p.color}`);
    const bg = p.highlight ?? p.shd; if (bg) st.push(`background-color:#${bg}`);
    if (p.font && p.font !== baseRun.font) st.push(`font-family:${/[\s,]/.test(p.font) ? `'${p.font.replace(/['"]/g, "")}'` : p.font}`);
    if (p.size && p.size !== baseRun.size) st.push(`font-size:${+(p.size * 4 / 3).toFixed(2)}px`);
    if (p.spacing) st.push(`letter-spacing:${+(p.spacing * 4 / 3).toFixed(2)}px`);
    if (p.caps) st.push("text-transform:uppercase");
    if (p.u === "double") st.push("text-decoration:underline", "text-decoration-style:double");
    else if (p.u && p.u !== "single") rb.add("underline-style", `Underline style "${p.u}" was imported as a single underline`, "info");
    if (st.length) h = `<span style="${st.join(";")}">${h}</span>`;
    if (p.sup) h = `<sup>${h}</sup>`;
    if (p.sub) h = `<sub>${h}</sub>`;
    if (p.strike) h = `<s>${h}</s>`;
    if (p.u) h = `<u>${h}</u>`;
    if (p.i) h = `<em>${h}</em>`;
    if (p.b) h = `<strong>${h}</strong>`;
    return h;
  }

  function drawing(d: El): string {
    const blip = Array.from(d.getElementsByTagNameNS(A, "blip"))[0];
    const uri = Array.from(d.getElementsByTagNameNS(A, "graphicData"))[0]?.getAttribute("uri") ?? "";
    if (/chart/i.test(uri)) { rb.add("chart", "Charts are not imported (shown as a placeholder)"); return "<em>[chart]</em>"; }
    if (/diagram/i.test(uri)) { rb.add("smartart", "SmartArt diagrams are not imported (shown as a placeholder)"); return "<em>[diagram]</em>"; }
    if (!blip) { rb.add("shape-or-textbox", "Shapes and text boxes are not imported"); return ""; }
    const src = imgDataUrl(rattr(blip, "embed") ?? ""); if (!src) return "";
    const ext = Array.from(d.getElementsByTagNameNS(WP, "extent"))[0];
    const cx = ext ? parseInt(ext.getAttribute("cx") ?? "0", 10) : 0, cy = ext ? parseInt(ext.getAttribute("cy") ?? "0", 10) : 0;
    const dp = Array.from(d.getElementsByTagNameNS(WP, "docPr"))[0];
    const alt = dp?.getAttribute("descr") ?? dp?.getAttribute("title") ?? "";
    if (d.getElementsByTagNameNS(WP, "anchor").length) rb.add("floating-image", "Floating (anchored) images were imported inline", "info");
    rb.count("images");
    return `<img src="${src}" alt="${esc(alt)}"${cx && cy ? ` style="width:${Math.round(cx / 9525)}px;height:${Math.round(cy / 9525)}px"` : ""}>`;
  }

  let fieldInstr = "", fieldState: "none" | "instr" | "result" = "none", fieldLink: string | null = null;
  function runHtml(run: El, pstyle: string | null, isHeading: boolean, link: string | null): string {
    tick();
    const rp = runProps(run, pstyle, isHeading);
    let out = "", text = "";
    const flush = () => { if (text) { out += wrap(text, rp); text = ""; } };
    for (const c of kids(run)) {
      switch (ln(c)) {
        case "t": if (fieldState !== "instr") text += c.textContent ?? ""; break;
        case "instrText": fieldInstr += c.textContent ?? ""; break;
        case "tab": text += " "; break;
        case "noBreakHyphen": text += "‑"; break;
        case "br": case "cr": {
          flush(); const t = wattr(c, "type");
          if (t === "page" || t === "column") rb.add("page-break", "Page/column breaks were not imported", "info"); else out += "<br>";
          break;
        }
        case "sym": rb.add("symbol", "Symbol-font characters (w:sym) were not imported"); break;
        case "footnoteReference": case "endnoteReference": rb.add("footnotes", "Footnotes/endnotes are not imported (the reference marker was dropped)"); break;
        case "drawing": flush(); out += drawing(c); break;
        case "pict": case "object": flush(); rb.add("legacy-object", "Legacy pictures / embedded OLE objects are not imported"); break;
        case "AlternateContent": { flush(); const ch = kids(c).find((x) => ln(x) === "Choice"); if (ch) for (const d of kids(ch)) if (ln(d) === "drawing") out += drawing(d); break; }
        case "fldChar": {
          const t = wattr(c, "fldCharType");
          if (t === "begin") { fieldInstr = ""; fieldState = "instr"; fieldLink = null; }
          else if (t === "separate") {
            fieldState = "result";
            const m = fieldInstr.match(/^\s*HYPERLINK\s+"([^"]+)"/i);
            if (m) fieldLink = m[1]; else if (fieldInstr.trim()) rb.add("field", "Fields (page numbers, TOC, dates…) were imported as their last computed text", "info");
          } else if (t === "end") { fieldState = "none"; fieldLink = null; }
          break;
        }
      }
    }
    flush();
    const href = link ?? fieldLink;
    if (href && out) {
      if (SAFE_LINK.test(href) || href.startsWith("#")) out = `<a href="${esc(href)}">${out}</a>`;
      else rb.add("link-unsafe", "A hyperlink with an unsupported scheme was imported as plain text");
    }
    return out;
  }

  const TRACKED = "Tracked changes: insertions were accepted and deletions dropped; revision history is not imported";
  function inline(p: El, pstyle: string | null, isHeading: boolean, link: string | null = null): string {
    let out = "";
    for (const c of kids(p)) {
      tick();
      switch (ln(c)) {
        case "r": out += runHtml(c, pstyle, isHeading, link); break;
        case "hyperlink": {
          const id = rattr(c, "id"), anchor = wattr(c, "anchor");
          let href: string | null = null;
          if (id) href = rels.get(id)?.target ?? null;
          else if (anchor) { href = "#" + anchor; rb.add("internal-link", "Internal links keep their bookmark name but the bookmark itself is not imported", "info"); }
          out += inline(c, pstyle, isHeading, href); break;
        }
        case "ins": case "moveTo": rb.add("tracked-changes", TRACKED); out += inline(c, pstyle, isHeading, link); break;
        case "del": case "moveFrom": rb.add("tracked-changes", TRACKED); break;
        case "sdt": out += inline(child(c, "sdtContent") ?? c, pstyle, isHeading, link); break;
        case "smartTag": case "customXml": case "fldSimple": out += inline(c, pstyle, isHeading, link); break;
        case "oMath": case "oMathPara": rb.add("equation", "Equations were flattened to plain text"); out += esc(Array.from(c.getElementsByTagName("*")).filter((x) => ln(x) === "t").map((x) => x.textContent).join("")); break;
        case "AlternateContent": { const ch = kids(c).find((x) => ln(x) === "Choice"); if (ch) out += inline(ch, pstyle, isHeading, link); break; }
        case "commentRangeStart": case "commentReference": rb.add("comments", "Comments are not imported"); break;
      }
    }
    return out;
  }

  // ---- paragraphs / lists / tables --------------------------------------------------------------------------
  type Open = { level: number; numId: string; tag: "ul" | "ol" };
  function paraProps(p: El): ParaProps {
    const pp: ParaProps = {};
    readPPr(defaultsP, pp);
    const direct: ParaProps = {}; readPPr(child(p, "pPr"), direct);
    const sid = direct.style ?? defaultParaStyle;
    for (const s of chain(sid)) { const t: ParaProps = {}; readPPr(s.pPr, t); Object.assign(pp, defined(t)); }
    Object.assign(pp, defined(direct));
    pp.style = sid ?? undefined;
    return pp;
  }
  function headingLevel(pp: ParaProps): number {
    const s = pp.style ? styles.get(pp.style) : undefined;
    const name = (s?.name ?? pp.style ?? "").toLowerCase();
    const m = name.match(/^heading\s*([1-6])$/); if (m) return +m[1];
    if (name === "title") return 1;
    if (name === "subtitle") return 2;
    if (pp.outline != null && pp.outline >= 0 && pp.outline <= 5) return pp.outline + 1;
    return 0;
  }
  function blockStyle(pp: ParaProps, list: boolean): string {
    const st: string[] = [];
    const al = ({ center: "center", right: "right", end: "right", both: "justify" } as Record<string, string>)[pp.jc ?? ""];
    if (al) st.push(`text-align:${al}`);
    if (!list) {
      if (pp.left) st.push(`margin-left:${px(pp.left)}px`);
      if (pp.first) st.push(`text-indent:${px(pp.first)}px`); else if (pp.hanging) st.push(`text-indent:-${px(pp.hanging)}px`);
    }
    if (pp.before) st.push(`margin-top:${px(pp.before)}px`);
    if (pp.after) st.push(`margin-bottom:${px(pp.after)}px`);
    if (pp.line) {
      if ((pp.lineRule ?? "auto") === "auto") { const r = +(pp.line / 240).toFixed(3); if (r !== 1) st.push(`line-height:${r}`); }
      else st.push(`line-height:${px(pp.line)}px`);
    }
    if (pp.shd) st.push(`background-color:#${pp.shd}`);
    return st.length ? ` style="${st.join(";")}"` : "";
  }

  function body(parent: El): string {
    let out = ""; const stack: Open[] = [];
    const closeTo = (level: number) => { while (stack.length && stack[stack.length - 1].level > level) out += `</li></${stack.pop()!.tag}>`; };
    const closeAll = () => { while (stack.length) out += `</li></${stack.pop()!.tag}>`; };
    const items = (el: El): El[] => kids(el).flatMap((c) => (ln(c) === "sdt" ? items(child(c, "sdtContent") ?? c) : ln(c) === "ins" || ln(c) === "customXml" || ln(c) === "smartTag" ? items(c) : [c]));
    for (const c of items(parent)) {
      tick();
      const name = ln(c);
      if (name === "p") {
        const pp = paraProps(c);
        const hl = headingLevel(pp);
        const inner = inline(c, pp.style ?? null, hl > 0);
        if (pp.numId && pp.numId !== "0" && !hl) {
          let level = Math.min(8, pp.ilvl ?? 0);
          const num = nums.get(pp.numId);
          const lvl = num ? abstracts.get(num.abs)?.get(level) : undefined;
          const isBullet = !lvl || lvl.fmt === "bullet" || lvl.fmt === "none";
          if (lvl && !isBullet && !NUMFMT[lvl.fmt]) rb.add("numbering-format:" + lvl.fmt, `Numbering format "${lvl.fmt}" was imported as decimal`, "info");
          const top = stack[stack.length - 1];
          level = Math.min(level, top ? top.level + 1 : 0);
          closeTo(level);
          const tag: "ul" | "ol" = isBullet ? "ul" : "ol";
          const cur = stack[stack.length - 1];
          if (cur && cur.level === level && (cur.numId !== pp.numId || cur.tag !== tag)) out += `</li></${stack.pop()!.tag}>`;
          const cur2 = stack[stack.length - 1];
          if (cur2 && cur2.level === level) out += "</li>";
          else {
            const start = num?.start.get(level) ?? lvl?.start ?? 1;
            const ls = lvl && NUMFMT[lvl.fmt] && NUMFMT[lvl.fmt] !== "decimal" ? ` style="list-style-type:${NUMFMT[lvl.fmt]}"` : "";
            out += tag === "ol" ? `<ol${start !== 1 ? ` start="${start}"` : ""}${ls}>` : "<ul>";
            stack.push({ level, numId: pp.numId, tag });
          }
          out += `<li><p${blockStyle(pp, true)}>${inner}</p>`; rb.count("list-items");
        } else {
          closeAll();
          if (hl) { out += `<h${hl}${blockStyle(pp, false)}>${inner}</h${hl}>`; rb.count("headings"); }
          else { out += `<p${blockStyle(pp, false)}${pp.bidi ? ' dir="rtl"' : ""}>${inner}</p>`; rb.count("paragraphs"); }
        }
      } else if (name === "tbl") { closeAll(); out += table(c); rb.count("tables"); }
      else if (name === "AlternateContent") rb.add("alternate-content", "Alternate-content blocks were skipped");
    }
    closeAll();
    return out;
  }

  const bw = (c: El | null): string | null => {
    if (!c) return null;
    const v = wattr(c, "val"); if (!v) return null;
    if (v === "nil" || v === "none") return "none";
    const sz = parseInt(wattr(c, "sz") ?? "4", 10);
    const w = Math.max(1, Math.round((sz / 8) * (4 / 3) * 100) / 100);
    const col = wattr(c, "color");
    const style = v === "double" ? "double" : v === "dashed" || v === "dashSmallGap" ? "dashed" : v === "dotted" ? "dotted" : "solid";
    return `${w}px ${style} ${col && HEX.test(col) ? "#" + col : "#000000"}`;
  };
  type TB = Record<string, string | null>;
  const SIDEMAP: Record<string, string> = { top: "top", left: "left", start: "left", bottom: "bottom", right: "right", end: "right", insideH: "insideH", insideV: "insideV" };
  function tblBorders(el: El | null): TB { const o: TB = {}; for (const c of kids(el)) { const m = SIDEMAP[ln(c)]; if (m) o[m] = bw(c); } return o; }

  function table(t: El): string {
    const tblPr = child(t, "tblPr");
    const sty = wattr(child(tblPr, "tblStyle"), "val");
    const tb: TB = {};
    for (const s of chain(sty)) { Object.assign(tb, tblBorders(child(s.tblPr, "tblBorders"))); if (s.hasConditional) rb.add("table-style-banding", "Table-style conditional formatting (banded rows, first-column emphasis…) was not applied", "info"); }
    Object.assign(tb, tblBorders(child(tblPr, "tblBorders")));
    const tw = child(tblPr, "tblW");
    let width = "";
    if (tw) { const ty = wattr(tw, "type"), v = parseInt(wattr(tw, "w") ?? "0", 10); if (ty === "dxa" && v) width = `width:${px(v)}px;`; else if (ty === "pct" && v) width = `width:${v / 50}%;`; }
    const jc = wattr(child(tblPr, "jc"), "val");
    const rowsEl = kids(t).filter((c) => ln(c) === "tr");
    type Cell = { el: El; col: number; span: number; vm: "restart" | "cont" | null; rowspan: number };
    const grid: Cell[][] = rowsEl.map((tr) => {
      let col = 0;
      return kids(tr).filter((c) => ln(c) === "tc").map((tc) => {
        const tcPr = child(tc, "tcPr");
        const span = parseInt(wattr(child(tcPr, "gridSpan"), "val") ?? "1", 10);
        const vmEl = child(tcPr, "vMerge");
        const vm = vmEl ? ((wattr(vmEl, "val") ?? "continue") === "restart" ? "restart" : "cont") : null;
        const cell: Cell = { el: tc, col, span, vm, rowspan: 1 };
        col += span; return cell;
      });
    });
    const nRows = grid.length;
    grid.forEach((row, ri) => row.forEach((c) => {
      if (c.vm === "restart") { let n = 1; while (ri + n < nRows && grid[ri + n].some((x) => x.col === c.col && x.vm === "cont")) n++; c.rowspan = n; }
    }));
    const lastCol = Math.max(0, ...grid.map((r) => r.reduce((a, c) => Math.max(a, c.col + c.span), 0)));
    let out = `<table style="border-collapse:collapse;${width}${jc === "center" ? "margin-left:auto;margin-right:auto;" : jc === "right" ? "margin-left:auto;" : ""}"><tbody>`;
    grid.forEach((row, ri) => {
      const trPr = child(rowsEl[ri], "trPr");
      const hdrEl = child(trPr, "tblHeader"); const header = !!hdrEl && on(hdrEl);
      const th = wattr(child(trPr, "trHeight"), "val");
      out += `<tr${th ? ` style="height:${px(parseInt(th, 10))}px"` : ""}>`;
      for (const c of row) {
        if (c.vm === "cont") continue;
        const tcPr = child(c.el, "tcPr"); const st: string[] = [];
        const fill = wattr(child(tcPr, "shd"), "fill"); if (fill && HEX.test(fill)) st.push(`background-color:#${fill}`);
        const own = tblBorders(child(tcPr, "tcBorders"));
        const sides: [string, string | null | undefined][] = [
          ["top", own.top ?? (ri === 0 ? tb.top : tb.insideH)], ["bottom", own.bottom ?? (ri + c.rowspan >= nRows ? tb.bottom : tb.insideH)],
          ["left", own.left ?? (c.col === 0 ? tb.left : tb.insideV)], ["right", own.right ?? (c.col + c.span >= lastCol ? tb.right : tb.insideV)],
        ];
        for (const [s, v] of sides) if (v && (v !== "none" || own[s] !== undefined)) st.push(`border-${s}:${v}`); // table-level "none" is the default look, not a property
        const va = wattr(child(tcPr, "vAlign"), "val"); if (va) st.push(`vertical-align:${va === "center" ? "middle" : va}`);
        const cw = child(tcPr, "tcW");
        if (cw && wattr(cw, "type") === "dxa") { const v = parseInt(wattr(cw, "w") ?? "0", 10); if (v && c.span === 1) st.push(`width:${px(v)}px`); }
        const tag = header ? "th" : "td";
        out += `<${tag}${c.span > 1 ? ` colspan="${c.span}"` : ""}${c.rowspan > 1 ? ` rowspan="${c.rowspan}"` : ""}${st.length ? ` style="${st.join(";")}"` : ""}>${body(c.el) || "<p></p>"}</${tag}>`;
      }
      out += "</tr>";
    });
    return out + "</tbody></table>";
  }

  const bodyEl = child(doc.documentElement, "body");
  if (!bodyEl) throw new ConversionError("INVALID_FILE", "Document has no body");
  let html = body(bodyEl);
  html = html.replace(/<p><\/p>$/, ""); // Word always ends a document with an empty paragraph after a final table

  for (const part of Object.keys(files)) {
    if (/^word\/(header|footer)\d*\.xml$/.test(part)) { if ((parseXml(strFromU8(files[part]), win, part).documentElement.textContent ?? "").trim()) rb.add("headers-footers", "Headers and footers are not imported"); }
    if (part === "word/footnotes.xml" || part === "word/endnotes.xml") {
      const d = parseXml(strFromU8(files[part]), win, part);
      const real = [...Array.from(d.getElementsByTagNameNS(W, "footnote")), ...Array.from(d.getElementsByTagNameNS(W, "endnote"))].filter((n) => !["separator", "continuationSeparator"].includes(wattr(n, "type") ?? "") && (n.textContent ?? "").trim());
      if (real.length) rb.add("footnotes", "Footnotes/endnotes are not imported (the reference marker was dropped)");
    }
    if (part === "word/comments.xml" && parseXml(strFromU8(files[part]), win, part).getElementsByTagNameNS(W, "comment").length) rb.add("comments", "Comments are not imported");
  }
  rb.add("page-layout", "Page size, margins, columns and section breaks are not part of the web document and were ignored", "info");
  return { html: html || "<p></p>", report: rb.build() };
}
