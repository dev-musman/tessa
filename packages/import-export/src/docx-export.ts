import {
  Document, Packer, Paragraph, TextRun, ExternalHyperlink, ImageRun, Table, TableRow, TableCell, WidthType, AlignmentType, HeadingLevel, LevelFormat,
  BorderStyle, ShadingType, TableBorders, VerticalAlign, UnderlineType, TableLayoutType, type ParagraphChild, type FileChild, type ILevelsOptions,
} from "docx";
import type { Node as PMNode, Mark } from "prosemirror-model";
import { TableMap } from "prosemirror-tables";
import { ReportBuilder, hex6, px, parseBorder, dataUrlToBytes, imageSize, SAFE_LINK, type ConversionReport, type BorderSpec } from "./common";

export type DocxExportOptions = {
  title?: string; creator?: string;
  /** Called for non-data image URLs. Return bytes to embed; the exporter never fetches remote URLs itself. */
  resolveImage?: (src: string) => Promise<{ data: Uint8Array; mime: string } | null> | { data: Uint8Array; mime: string } | null;
};
export type DocxExportResult = { data: ArrayBuffer; report: ConversionReport };

const PX_TW = (n: number) => Math.round(n * 15);
const CODE_FONT = "Courier New";
const HEADINGS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6];
const ALIGN: Record<string, (typeof AlignmentType)[keyof typeof AlignmentType]> = { left: AlignmentType.LEFT, right: AlignmentType.RIGHT, center: AlignmentType.CENTER, justify: AlignmentType.JUSTIFIED };
const BSTYLE: Record<string, (typeof BorderStyle)[keyof typeof BorderStyle]> = { solid: BorderStyle.SINGLE, dashed: BorderStyle.DASHED, dotted: BorderStyle.DOTTED, double: BorderStyle.DOUBLE, groove: BorderStyle.SINGLE, ridge: BorderStyle.SINGLE, inset: BorderStyle.SINGLE, outset: BorderStyle.SINGLE };
const LIST_FMT: Record<string, (typeof LevelFormat)[keyof typeof LevelFormat]> = { decimal: LevelFormat.DECIMAL, "lower-alpha": LevelFormat.LOWER_LETTER, "upper-alpha": LevelFormat.UPPER_LETTER, "lower-roman": LevelFormat.LOWER_ROMAN, "upper-roman": LevelFormat.UPPER_ROMAN };
const BULLETS = ["•", "◦", "▪"];

type Ctx = { rb: ReportBuilder; opts: DocxExportOptions; numbering: { reference: string; levels: ILevelsOptions[] }[]; listSeq: number; images: Map<string, { data: Uint8Array; mime: string } | null> };

function border(b: BorderSpec) {
  if (b === null) return undefined;
  if (b === "none") return { style: BorderStyle.NONE, size: 0, color: "auto" };
  return { style: BSTYLE[b.style] ?? BorderStyle.SINGLE, size: Math.max(2, Math.min(96, Math.round(b.width * 6))), color: b.color ?? "000000" };
}

function levelsFor(kind: "bullet" | "ordered", style: string | null, start: number): ILevelsOptions[] {
  const fmts = ["decimal", "lower-alpha", "lower-roman"];
  return Array.from({ length: 9 }, (_, i) => {
    const left = 720 * (i + 1), hanging = 360;
    if (kind === "bullet") return { level: i, format: LevelFormat.BULLET, text: BULLETS[i % 3], alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left, hanging } } } };
    const f = LIST_FMT[(i === 0 ? style : null) ?? ""] ?? LIST_FMT[fmts[i % 3]];
    return { level: i, format: f, text: `%${i + 1}.`, alignment: AlignmentType.LEFT, start: i === 0 ? start : 1, style: { paragraph: { indent: { left, hanging } } } };
  });
}

function runStyle(marks: readonly Mark[], ctx: Ctx, inCode: boolean) {
  const o: Record<string, any> = {};
  for (const m of marks) {
    switch (m.type.name) {
      case "bold": o.bold = true; break;
      case "italic": o.italics = true; break;
      case "underline": o.underline = o.underline ?? { type: UnderlineType.SINGLE }; break;
      case "strike": o.strike = true; break;
      case "sup": o.superScript = true; break;
      case "sub": o.subScript = true; break;
      case "code": o.font = CODE_FONT; break;
      case "suggestion": ctx.rb.add("suggestions-flattened", "Pending suggestions are exported as formatted text (insertions green/underlined, deletions red/struck through), not as Word tracked changes", "warning"); if (m.attrs.type === "del") { o.strike = true; o.color = "B91C1C"; } else { o.underline = o.underline ?? { type: UnderlineType.SINGLE }; o.color = "047857"; } break;
      case "comment": ctx.rb.add("comments-not-exported", "Comment threads are not exported (the commented text is kept)", "info"); break;
      case "textStyle": {
        const a = m.attrs; const c = hex6(a.color), bg = hex6(a.background);
        if (c) o.color = c;
        if (bg) o.shading = { type: ShadingType.CLEAR, fill: bg, color: "auto" };
        if (a.fontFamily) { const f = String(a.fontFamily).split(",")[0].trim().replace(/^["']|["']$/g, ""); if (f && !/^(inherit|initial|serif|sans-serif|monospace)$/i.test(f)) o.font = f; else if (/monospace/i.test(String(a.fontFamily))) o.font = CODE_FONT; }
        const fs = a.fontSize ? px(a.fontSize) : null; if (fs) o.size = Math.max(2, Math.round(fs * 0.75 * 2));
        const ls = a.letterSpacing ? px(a.letterSpacing) : null; if (ls) o.characterSpacing = Math.round(ls * 15);
        if (a.textTransform === "uppercase") o.allCaps = true;
        else if (a.textTransform === "lowercase" || a.textTransform === "capitalize") ctx.rb.add("text-transform", "text-transform lowercase/capitalize has no Word run property; the text was exported as typed");
        if (a.doubleUnderline) o.underline = { type: UnderlineType.DOUBLE };
        break;
      }
    }
  }
  if (inCode) o.font = CODE_FONT;
  return o;
}

async function inlineChildren(node: PMNode, ctx: Ctx, inCode = false): Promise<ParagraphChild[]> {
  const out: ParagraphChild[] = [];
  let linkGroup: { href: string; runs: ParagraphChild[] } | null = null;
  const flush = () => { if (linkGroup) { out.push(new ExternalHyperlink({ link: linkGroup.href, children: linkGroup.runs as any })); linkGroup = null; } };
  const push = (run: ParagraphChild, link: string | null) => {
    if (link) { if (!linkGroup || linkGroup.href !== link) { flush(); linkGroup = { href: link, runs: [] }; } linkGroup.runs.push(run); }
    else { flush(); out.push(run); }
  };
  const kids: { n: PMNode }[] = []; node.forEach((n) => kids.push({ n }));
  for (const { n } of kids) {
    const lm = n.marks.find((m) => m.type.name === "link");
    let link: string | null = null;
    if (lm) { if (SAFE_LINK.test(lm.attrs.href)) link = lm.attrs.href; else ctx.rb.add("link-unsafe", "A link with a non-http(s)/mailto/tel target was exported as plain text"); }
    const st = runStyle(n.marks, ctx, inCode);
    if (link) { st.style = undefined; st.color = st.color ?? "0563C1"; st.underline = st.underline ?? { type: UnderlineType.SINGLE }; }
    if (n.isText) {
      const parts = n.text!.split("\n");
      parts.forEach((t, i) => push(new TextRun({ text: t, ...st, ...(i > 0 ? { break: 1 } : {}) }), link));
    } else if (n.type.name === "hard_break") push(new TextRun({ break: 1 }), link);
    else if (n.type.name === "mention") {
      ctx.rb.add("mention-flattened", "Mentions are exported as their visible text (Word has no mention object)", "info");
      const url = n.attrs.url && SAFE_LINK.test(n.attrs.url) ? n.attrs.url : null;
      push(new TextRun({ text: (n.attrs.trigger ?? "@") + n.attrs.label, color: "1D4ED8", shading: { type: ShadingType.CLEAR, fill: "E0E7FF", color: "auto" } }), url ?? link);
    } else if (n.type.name === "math") {
      ctx.rb.add("math-as-text", "Formulas are exported as their LaTeX source text (no Word equation object)", "warning");
      push(new TextRun({ text: n.attrs.latex, italics: true, font: "Cambria Math" }), link);
    } else if (n.type.name === "image") {
      flush(); out.push(...(await imageRun(n, ctx)));
    }
  }
  flush();
  return out;
}

async function imageRun(n: PMNode, ctx: Ctx): Promise<ParagraphChild[]> {
  const src: string = n.attrs.src;
  let img = dataUrlToBytes(src);
  if (!img && !/^blob:/i.test(src) && ctx.opts.resolveImage) {
    if (!ctx.images.has(src)) { try { const r = await ctx.opts.resolveImage(src); ctx.images.set(src, r ? { data: r.data, mime: r.mime } : null); } catch { ctx.images.set(src, null); } }
    const r = ctx.images.get(src); if (r) img = { bytes: r.data, mime: r.mime };
  }
  if (!img) { ctx.rb.add("image-not-embedded", "Images that are not data URLs and were not supplied by resolveImage() could not be embedded; the alt text was exported instead"); return [new TextRun({ text: n.attrs.alt ? `[image: ${n.attrs.alt}]` : "[image]", italics: true, color: "666666" })]; }
  const type = img.mime === "image/jpeg" ? "jpg" : img.mime === "image/png" ? "png" : img.mime === "image/gif" ? "gif" : img.mime === "image/bmp" ? "bmp" : null;
  if (!type) { ctx.rb.add("image-format", "WebP images cannot be embedded in DOCX by this exporter; alt text was exported instead"); return [new TextRun({ text: n.attrs.alt ? `[image: ${n.attrs.alt}]` : "[image]", italics: true })]; }
  const natural = imageSize(img.bytes);
  let w = px(n.attrs.width), h = px(n.attrs.height);
  if (natural) { if (w && !h) h = (w * natural.height) / natural.width; else if (h && !w) w = (h * natural.width) / natural.height; else if (!w && !h) { w = natural.width; h = natural.height; } }
  if (!w || !h) { w = w ?? 200; h = h ?? 120; ctx.rb.add("image-size-guessed", "An image without dimensions and with an unreadable header was given a default size", "info"); }
  const maxW = 600; if (w > maxW) { h = (h * maxW) / w; w = maxW; }
  ctx.rb.count("images");
  return [new ImageRun({ type: type as any, data: img.bytes, transformation: { width: Math.round(w), height: Math.round(h) }, altText: { name: n.attrs.alt || "image", description: n.attrs.alt || "", title: n.attrs.title || "" } })];
}

function paraProps(attrs: Record<string, any>, ctx: Ctx, extra: Record<string, any> = {}) {
  const o: Record<string, any> = { ...extra };
  if (attrs.align && ALIGN[attrs.align]) o.alignment = ALIGN[attrs.align];
  if (attrs.dir === "rtl") { o.bidirectional = true; if (!o.alignment) o.alignment = AlignmentType.START; }
  const left = attrs.marginLeft ? px(attrs.marginLeft) : null, first = attrs.textIndent ? px(attrs.textIndent) : null;
  if (left || first) o.indent = { ...(o.indent ?? {}), ...(left ? { left: PX_TW(left) + (o.indent?.left ?? 0) } : {}), ...(first ? (first >= 0 ? { firstLine: PX_TW(first) } : { hanging: PX_TW(-first) }) : {}) };
  const sp: Record<string, number | string> = {};
  const mt = attrs.marginTop ? px(attrs.marginTop) : null, mb = attrs.marginBottom ? px(attrs.marginBottom) : null;
  if (mt != null) sp.before = PX_TW(mt); if (mb != null) sp.after = PX_TW(mb);
  if (attrs.lineHeight) { const lh = String(attrs.lineHeight); if (/^[\d.]+$/.test(lh)) { sp.line = Math.round(parseFloat(lh) * 240); sp.lineRule = "auto"; } else { const p = px(lh); if (p) { sp.line = PX_TW(p); sp.lineRule = "exact"; } else if (/%$/.test(lh)) { sp.line = Math.round((parseFloat(lh) / 100) * 240); sp.lineRule = "auto"; } } }
  if (Object.keys(sp).length) o.spacing = { ...(o.spacing ?? {}), ...sp };
  const bg = hex6(attrs.background); if (bg) o.shading = { type: ShadingType.CLEAR, fill: bg, color: "auto" };
  void ctx;
  return o;
}

type ListCtx = { reference: string; kind: "bullet" | "ordered" } | null;

async function blocks(parent: PMNode, ctx: Ctx, opts: { quote?: number; list?: { ref: ListCtx; level: number }; align?: string | null } = {}): Promise<FileChild[]> {
  const out: FileChild[] = [];
  const kids: PMNode[] = []; parent.forEach((n) => kids.push(n));
  const q = opts.quote ?? 0;
  for (const n of kids) {
    switch (n.type.name) {
      case "video": case "audio": {
        ctx.rb.add("media-as-link", "Video/audio cannot be embedded in DOCX; each is exported as a paragraph showing its address", "warning");
        out.push(new Paragraph({ children: [new TextRun({ text: (n.type.name === "video" ? "\u25B6 Video: " : "\u266A Audio: ") + String(n.attrs.src ?? ""), color: "1D4ED8" })] })); break;
      }
      case "paragraph": case "heading": case "gallery": {
        const heading = n.type.name === "heading" ? HEADINGS[Math.min(5, Math.max(0, n.attrs.level - 1))] : undefined;
        const extra: any = { ...(heading ? { heading } : {}) };
        if (q) { extra.indent = { left: 720 * q }; extra.border = { left: { style: BorderStyle.SINGLE, size: 12, color: "CCCCCC", space: 8 } }; }
        out.push(new Paragraph({ ...paraProps(n.attrs.align || !opts.align ? n.attrs : { ...n.attrs, align: opts.align }, ctx, extra), children: await inlineChildren(n, ctx) })); ctx.rb.count(n.type.name === "heading" ? "headings" : "paragraphs"); break;
      }
      case "blockquote": out.push(...(await blocks(n, ctx, { quote: q + 1 }))); break;
      case "code_block": {
        const lines = n.textContent.split("\n");
        for (const l of lines) out.push(new Paragraph({ shading: { type: ShadingType.CLEAR, fill: "F5F5F5", color: "auto" }, children: [new TextRun({ text: l, font: CODE_FONT })] }));
        break;
      }
      case "horizontal_rule": out.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "999999", space: 1 } }, children: [] })); break;
      case "bullet_list": case "ordered_list": out.push(...(await listBlocks(n, ctx, opts.list ?? null))); break;
      case "table": out.push(await tableBlock(n, ctx)); { const next = kids[kids.indexOf(n) + 1]; if (!next || next.type.name === "table") out.push(new Paragraph({ children: [] })); } ctx.rb.count("tables"); break;
      case "embed": {
        ctx.rb.add("embed-as-link", "Link cards are exported as a hyperlink; the thumbnail is not embedded in the DOCX", "info");
        const url = n.attrs.url && SAFE_LINK.test(n.attrs.url) ? n.attrs.url : null;
        const label = new TextRun({ text: "\u25B6 " + (n.attrs.title || n.attrs.url), ...(url ? { color: "0563C1", underline: { type: UnderlineType.SINGLE } } : {}) });
        out.push(new Paragraph({ children: [url ? new ExternalHyperlink({ link: url, children: [label] }) : label] }));
        break;
      }
      case "attachment": {
        ctx.rb.add("attachment-link", "Attachments are exported as a text link; the file itself is not embedded in the DOCX", "info");
        const url = n.attrs.url && SAFE_LINK.test(n.attrs.url) ? n.attrs.url : null;
        const label = new TextRun({ text: "\u{1F4CE} " + n.attrs.name, ...(url ? { color: "0563C1", underline: { type: UnderlineType.SINGLE } } : {}) });
        out.push(new Paragraph({ children: [url ? new ExternalHyperlink({ link: url, children: [label] }) : label] }));
        break;
      }
      default: ctx.rb.add("unknown-node:" + n.type.name, `Node type "${n.type.name}" has no DOCX mapping and was skipped`);
    }
  }
  return out;
}

async function listBlocks(list: PMNode, ctx: Ctx, parent: { ref: ListCtx; level: number } | null): Promise<FileChild[]> {
  const kind = list.type.name === "bullet_list" ? "bullet" : "ordered";
  let ref: ListCtx; let level: number;
  if (parent && parent.ref && parent.ref.kind === kind) { ref = parent.ref; level = Math.min(8, parent.level + 1); }
  else {
    const reference = `ue-list-${++ctx.listSeq}`;
    ctx.numbering.push({ reference, levels: levelsFor(kind, list.attrs.listStyle ?? null, kind === "ordered" ? list.attrs.order ?? 1 : 1) });
    ref = { reference, kind }; level = parent ? Math.min(8, parent.level + 1) : 0;
  }
  if (kind === "bullet" && list.attrs.listStyle && list.attrs.listStyle !== "disc") ctx.rb.add("list-marker-style", "Custom bullet marker styles (circle/square/…) are exported with Word's default bullet glyphs", "info");
  const out: FileChild[] = [];
  const items: PMNode[] = []; list.forEach((n) => items.push(n));
  for (const li of items) {
    let first = true;
    const kids: PMNode[] = []; li.forEach((n) => kids.push(n));
    for (const k of kids) {
      if (first && k.type.name === "paragraph") {
        out.push(new Paragraph({ ...paraProps({ ...k.attrs, marginLeft: null, textIndent: null }, ctx), numbering: { reference: ref!.reference, level }, children: [...(li.attrs.checked === null || li.attrs.checked === undefined ? [] : [new TextRun({ text: li.attrs.checked ? "\u2611 " : "\u2610 " })]), ...(await inlineChildren(k, ctx))] }));
        ctx.rb.count("list-items"); first = false;
      } else if (k.type.name === "bullet_list" || k.type.name === "ordered_list") out.push(...(await listBlocks(k, ctx, { ref, level })));
      else out.push(...(await blocks({ forEach: (f: any) => f(k, 0, 0) } as any, ctx)));
      first = false;
    }
  }
  return out;
}

async function tableBlock(t: PMNode, ctx: Ctx): Promise<Table> {
  const rows: TableRow[] = [];
  const rowNodes: PMNode[] = []; t.forEach((r) => rowNodes.push(r));
  const colWidths: number[] = [];
  let tw = t.attrs.width ? px(t.attrs.width) : null; const pct = typeof t.attrs.width === "string" && /%$/.test(t.attrs.width) ? parseFloat(t.attrs.width) : null; if (pct) tw = null;
  for (const [ri, row] of rowNodes.entries()) {
    const cells: TableCell[] = [];
    const cellNodes: PMNode[] = []; row.forEach((c) => cellNodes.push(c));
    let col = 0;
    for (const c of cellNodes) {
      const cw: number[] | null = c.attrs.colwidth;
      const span = c.attrs.colspan ?? 1;
      if (cw) for (let i = 0; i < span; i++) if (cw[i] && !colWidths[col + i]) colWidths[col + i] = cw[i];
      const width = cw && cw.every(Boolean) ? { size: PX_TW(cw.reduce((a, b) => a + b, 0)), type: WidthType.DXA } : undefined;
      const bg = hex6(c.attrs.background) ?? hex6(row.attrs.background) ?? hex6(t.attrs.background);
      const borders: Record<string, any> = {};
      for (const [k, side] of [["borderTop", "top"], ["borderRight", "right"], ["borderBottom", "bottom"], ["borderLeft", "left"]] as const) { const b = border(parseBorder(c.attrs[k])); if (b) borders[side] = b; }
      const pad = c.attrs.padding ? px(String(c.attrs.padding).split(/\s+/)[0]) : null;
      const kidsOut = await blocks(c, ctx, { align: c.attrs.hAlign });
      cells.push(new TableCell({
        children: (kidsOut.length ? kidsOut : [new Paragraph({ children: [] })]) as any,
        columnSpan: span > 1 ? span : undefined, rowSpan: (c.attrs.rowspan ?? 1) > 1 ? c.attrs.rowspan : undefined, width,
        shading: bg ? { type: ShadingType.CLEAR, fill: bg, color: "auto" } : undefined,
        borders: Object.keys(borders).length ? borders : undefined,
        verticalAlign: c.attrs.vAlign === "middle" ? VerticalAlign.CENTER : c.attrs.vAlign === "bottom" ? VerticalAlign.BOTTOM : c.attrs.vAlign === "top" ? VerticalAlign.TOP : undefined,
        margins: pad ? { top: PX_TW(pad), bottom: PX_TW(pad), left: PX_TW(pad), right: PX_TW(pad) } : undefined,
      }));
      if (c.attrs.formula) ctx.rb.add("formula-dropped", "Spreadsheet formulas on pasted cells are not exported to DOCX (only the displayed value)", "info");
      col += span;
    }
    const h = row.attrs.height ? px(row.attrs.height) : null;
    rows.push(new TableRow({ children: cells, tableHeader: ri === 0 && cellNodes.every((c) => c.type.name === "table_header"), height: h ? { value: PX_TW(h), rule: "atLeast" as any } : undefined }));
  }
  const ncols = TableMap.get(t).width;
  const known = colWidths.filter(Boolean); const fallback = known.length ? known.reduce((a, b) => a + b, 0) / known.length : Math.round(600 / Math.max(1, ncols));
  const grid = Array.from({ length: ncols }, (_, i) => PX_TW(colWidths[i] || fallback));
  return new Table({
    rows, columnWidths: grid, borders: TableBorders.NONE, layout: t.attrs.layout === "fixed" ? TableLayoutType.FIXED : TableLayoutType.AUTOFIT,
    width: tw ? { size: PX_TW(tw), type: WidthType.DXA } : pct ? { size: Math.round(pct), type: WidthType.PERCENTAGE } : { size: 100, type: WidthType.PERCENTAGE },
    alignment: t.attrs.align === "center" ? AlignmentType.CENTER : t.attrs.align === "right" ? AlignmentType.RIGHT : undefined,
  });
}

export async function exportDocx(doc: PMNode, opts: DocxExportOptions = {}): Promise<DocxExportResult> {
  const ctx: Ctx = { rb: new ReportBuilder("docx", "export"), opts, numbering: [], listSeq: 0, images: new Map() };
  const children = await blocks(doc, ctx);
  const d = new Document({
    title: opts.title ?? "", creator: opts.creator ?? "Tessa",
    // headings: explicit neutral styles. The library default paints headings blue (2E74B5), which would add a colour the author never chose.
    styles: { default: Object.fromEntries([32, 28, 26, 24, 22, 22].map((size, i) => [`heading${i + 1}`, { run: { size, bold: true } }])) as any },
    numbering: { config: ctx.numbering.map((n) => ({ reference: n.reference, levels: n.levels })) },
    sections: [{ children: children.length ? children : [new Paragraph({ children: [] })] }],
  });
  const data = await Packer.toArrayBuffer(d);
  return { data, report: ctx.rb.build() };
}
