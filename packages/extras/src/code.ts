import { Plugin, PluginKey } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import hljs from "highlight.js/lib/core";
import javascript from "highlight.js/lib/languages/javascript";
import typescript from "highlight.js/lib/languages/typescript";
import json from "highlight.js/lib/languages/json";
import xml from "highlight.js/lib/languages/xml";
import css from "highlight.js/lib/languages/css";
import python from "highlight.js/lib/languages/python";
import sql from "highlight.js/lib/languages/sql";
import bash from "highlight.js/lib/languages/bash";
import java from "highlight.js/lib/languages/java";
import csharp from "highlight.js/lib/languages/csharp";
import go from "highlight.js/lib/languages/go";
import yaml from "highlight.js/lib/languages/yaml";
import markdown from "highlight.js/lib/languages/markdown";
import type { EditorPlugin } from "@dev-usma-07/core";

const LANGS: Record<string, any> = { javascript, typescript, json, xml, css, python, sql, bash, java, csharp, go, yaml, markdown };
for (const [n, l] of Object.entries(LANGS)) hljs.registerLanguage(n, l);
const ALIAS: Record<string, string> = { js: "javascript", ts: "typescript", html: "xml", py: "python", sh: "bash", cs: "csharp", yml: "yaml", md: "markdown" };
export const CODE_LANGUAGES = Object.keys(LANGS);
export const resolveLanguage = (l: string | null | undefined) => { const n = (l ?? "").toLowerCase(); const r = ALIAS[n] ?? n; return LANGS[r] ? r : null; };

const STYLE = `.ue-content pre[data-language]{position:relative}.ue-content pre[data-language]::before{content:attr(data-language);position:absolute;top:4px;right:8px;font:11px system-ui;color:#6b7280;text-transform:uppercase}
.hljs-keyword,.hljs-built_in,.hljs-literal,.hljs-selector-tag{color:#7c3aed}.hljs-string,.hljs-attr,.hljs-regexp{color:#059669}.hljs-number,.hljs-symbol,.hljs-bullet{color:#d97706}.hljs-comment,.hljs-quote{color:#6b7280;font-style:italic}.hljs-title,.hljs-name,.hljs-section,.hljs-function{color:#2563eb}.hljs-tag,.hljs-attribute,.hljs-variable,.hljs-type{color:#dc2626}`;

/** Token ranges of a highlight.js result (offsets into the plain code string). */
export function highlightRanges(code: string, language: string): { from: number; to: number; cls: string }[] {
  const lang = resolveLanguage(language); if (!lang || code.length > 100_000) return [];
  const html = hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
  const box = document.createElement("div"); box.innerHTML = html; const out: { from: number; to: number; cls: string }[] = []; let off = 0;
  const walk = (n: Node) => { for (const c of Array.from(n.childNodes)) { if (c.nodeType === 3) off += c.textContent!.length; else { const s = off; walk(c); const cls = (c as HTMLElement).className; if (cls && off > s) out.push({ from: s, to: off, cls }); } } };
  walk(box); return out;
}

/** Syntax highlighting for code blocks that have a language (purely visual decorations: the document and its HTML export hold only the plain code + data-language). */
export function codeHighlight(): EditorPlugin & { languages: string[] } {
  const key = new PluginKey("ips-code");
  return {
    name: "code-highlight", version: "0.1.0", languages: CODE_LANGUAGES,
    initialize(ctx) {
      if (!document.getElementById("ue-code-styles")) { const s = document.createElement("style"); s.id = "ue-code-styles"; s.textContent = STYLE; document.head.appendChild(s); }
      ctx.registerCommand("codeLanguage", (p) => {
        const v = ctx.editor.view, { $from } = v.state.selection;
        for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === "code_block") { const language = p ? resolveLanguage(String(p)) ?? null : null; if (p && !language) return false; v.dispatch(v.state.tr.setNodeMarkup($from.before(d), undefined, { ...$from.node(d).attrs, language })); return true; }
        return false;
      });
      ctx.addProseMirrorPlugin(new Plugin({
        key,
        props: {
          decorations(state) {
            const ds: Decoration[] = [];
            state.doc.descendants((n, pos) => { if (n.type.name !== "code_block") return n.isBlock && !n.isTextblock; if (n.attrs.language) for (const r of highlightRanges(n.textContent, n.attrs.language)) ds.push(Decoration.inline(pos + 1 + r.from, pos + 1 + r.to, { class: r.cls })); return false; });
            return ds.length ? DecorationSet.create(state.doc, ds) : null;
          },
        },
      }));
    },
  };
}
