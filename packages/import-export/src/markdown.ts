import { marked } from "marked";
import { TableMap } from "prosemirror-tables";
import type { Node as PMNode } from "prosemirror-model";
import { ReportBuilder, esc, type ConversionReport } from "./common";

const escMd = (s: string) => s.replace(/([\\`*_[\]<>|])/g, "\\$1");

export function exportMarkdown(doc: PMNode): { markdown: string; report: ConversionReport } {
  const rb = new ReportBuilder("markdown", "export");
  const lostFmt = new Set<string>();

  const inline = (n: PMNode): string => {
    let out = "";
    n.forEach((c) => {
      if (c.isText) {
        let t = escMd(c.text!);
        const has = (name: string) => c.marks.find((m) => m.type.name === name);
        if (has("code")) t = "`" + c.text!.replace(/`/g, "'") + "`";
        if (has("strike")) t = `~~${t}~~`;
        if (has("italic")) t = `*${t}*`;
        if (has("bold")) t = `**${t}**`;
        if (has("underline")) { t = `<u>${t}</u>`; rb.add("underline-html", "Underline has no Markdown syntax; exported as inline <u> HTML", "info"); }
        if (has("sup")) t = `<sup>${t}</sup>`; if (has("sub")) t = `<sub>${t}</sub>`;
        const ts = has("textStyle"); if (ts) for (const [k, v] of Object.entries(ts.attrs)) if (v) lostFmt.add(k === "color" ? "text colour" : k === "background" ? "highlight" : k);
        const link = has("link"); if (link) t = `[${t}](${String(link.attrs.href).replace(/[()\s]/g, (ch) => encodeURIComponent(ch))})`;
        out += t;
      } else if (c.type.name === "hard_break") out += "  \n";
      else if (c.type.name === "image") out += `![${escMd(c.attrs.alt ?? "")}](${String(c.attrs.src).replace(/[()\s]/g, (ch) => encodeURIComponent(ch))})`;
      else if (c.type.name === "math") { out += c.attrs.display ? "$" + c.attrs.latex + "$" : "$" + c.attrs.latex + "$"; rb.add("math-latex", "Formulas are exported as $LaTeX$ source (rendering depends on the Markdown viewer)", "info"); }
      else if (c.type.name === "mention") { out += c.attrs.url ? `[${escMd((c.attrs.trigger ?? "@") + c.attrs.label)}](${c.attrs.url})` : escMd((c.attrs.trigger ?? "@") + c.attrs.label); rb.add("mention-flattened", "Mentions are exported as text/links", "info"); }
    });
    return out;
  };
  const blockAttrs = (n: PMNode) => { if (n.attrs.align || n.attrs.background || n.attrs.marginLeft || n.attrs.lineHeight) lostFmt.add("paragraph alignment/indent/spacing/background"); };

  const blocks = (parent: PMNode, indent = ""): string[] => {
    const out: string[] = [];
    parent.forEach((n) => {
      switch (n.type.name) {
        case "paragraph": blockAttrs(n); out.push(indent + inline(n)); break;
        case "heading": blockAttrs(n); out.push(indent + "#".repeat(n.attrs.level) + " " + inline(n)); break;
        case "blockquote": out.push(blocks(n).join("\n\n").split("\n").map((l) => "> " + l).join("\n")); break;
        case "code_block": out.push("```\n" + n.textContent + "\n```"); break;
        case "horizontal_rule": out.push("---"); break;
        case "bullet_list": case "ordered_list": out.push(list(n, indent)); break;
        case "table": out.push(table(n)); break;
        case "embed": out.push(`[\u25B6 ${escMd(n.attrs.title || n.attrs.url)}](${n.attrs.url})`); break;
        case "attachment": out.push(n.attrs.url ? `[\u{1F4CE} ${escMd(n.attrs.name)}](${n.attrs.url})` : `\u{1F4CE} ${escMd(n.attrs.name)}`); break;
      }
    });
    return out;
  };
  const list = (n: PMNode, indent: string): string => {
    const lines: string[] = []; let i = n.type.name === "ordered_list" ? n.attrs.order ?? 1 : 0;
    n.forEach((li) => {
      const task = li.attrs.checked !== undefined && li.attrs.checked !== null ? (li.attrs.checked ? "[x] " : "[ ] ") : ""; const marker = (n.type.name === "ordered_list" ? `${i++}. ` : "- ") + task;
      const pad = indent + " ".repeat(marker.length);
      let first = true;
      li.forEach((k) => {
        if (first) { lines.push(indent + marker + inline(k)); first = false; }
        else if (k.type.name === "bullet_list" || k.type.name === "ordered_list") lines.push(list(k, pad));
        else lines.push(blocks({ forEach: (f: any) => f(k, 0, 0) } as any, pad).join("\n"));
      });
    });
    return lines.join("\n");
  };
  const table = (t: PMNode): string => {
    let simple = true; const tm = TableMap.get(t);
    t.descendants((c) => { if (c.type.name === "table_cell" || c.type.name === "table_header") { if ((c.attrs.colspan ?? 1) > 1 || (c.attrs.rowspan ?? 1) > 1 || c.childCount > 1 || c.firstChild?.type.name !== "paragraph") simple = false; return false; } return true; });
    if (!simple) { rb.add("table-as-html", "Tables with merged cells or block content cannot be written as a Markdown table; they were exported as HTML"); return htmlTable(t); }
    const rows: string[][] = [];
    t.forEach((r) => { const cells: string[] = []; r.forEach((c) => { cells.push(inline(c.firstChild!).replace(/\n/g, " ")); if (c.attrs.background) lostFmt.add("cell background/borders"); }); rows.push(cells); });
    const w = tm.width; const norm = rows.map((r) => Array.from({ length: w }, (_, i) => r[i] ?? ""));
    if (!norm.length) return "";
    return [norm[0], norm[0].map(() => "---"), ...norm.slice(1)].map((r) => "| " + r.join(" | ") + " |").join("\n");
  };
  const htmlTable = (t: PMNode): string => {
    let h = "<table>";
    t.forEach((r) => { h += "<tr>"; r.forEach((c) => { const tag = c.type.name === "table_header" ? "th" : "td"; h += `<${tag}${c.attrs.colspan > 1 ? ` colspan="${c.attrs.colspan}"` : ""}${c.attrs.rowspan > 1 ? ` rowspan="${c.attrs.rowspan}"` : ""}>${esc(c.textBetween(0, c.content.size, " "))}</${tag}>`; }); h += "</tr>"; });
    return h + "</table>";
  };

  const markdown = blocks(doc).join("\n\n") + "\n";
  if (lostFmt.size) rb.add("formatting-not-in-markdown", `Formatting with no Markdown equivalent was dropped: ${[...lostFmt].join(", ")}`);
  return { markdown, report: rb.build() };
}

/** Markdown -> HTML (GFM). The result must still go through the sanitising import pipeline. */
export function markdownToHtml(md: string): { html: string; report: ConversionReport } {
  const rb = new ReportBuilder("markdown", "import");
  const html = marked.parse(md, { gfm: true, async: false }) as string;
  if (/<(script|iframe|object|embed|style|form)\b/i.test(html)) rb.add("raw-html", "Raw HTML in the Markdown included active/embedded elements; they are removed by the sanitiser");
  return { html, report: rb.build() };
}
