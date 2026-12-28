import { Plugin } from "prosemirror-state";
import type { EditorState, Transaction } from "prosemirror-state";
import { ReplaceStep } from "prosemirror-transform";
import { schema } from "@dev-usma-07/schema";

export type LinkKind = "web" | "email" | "tel" | "anchor" | "internal" | "relative";
export type LinksConfig = {
  /** Extra schemes the host allows for business links, e.g. ["crm", "ticket"]. Note: the paste sanitiser still strips schemes it does not know. */
  internalSchemes?: string[];
  defaultTarget?: "_blank" | null;
  autolink?: boolean;
  /** Open a link with a single click while editing. Default false: a click shows the link options and Ctrl/Cmd+click opens it. Read-only editors always open links on click. */
  openOnClick?: boolean;
  /** Async host validation (e.g. check the URL is reachable/allowed). Result is advisory for the UI. */
  validate?: (href: string, kind: LinkKind) => Promise<boolean | string> | boolean | string;
  /** Host link picker for business entities. */
  pick?: () => Promise<{ href: string; title?: string; text?: string } | null>;
};
export type LinkCheck = { ok: true; href: string; kind: LinkKind } | { ok: false; reason: string };

const EMAIL = /^[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]{2,}$/;
const PHONE = /^\+?[\d\s().-]{6,}$/;
const DOMAIN = /^(?:www\.|[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:[:/?#]|$))/i;

/** Normalise user input into a safe href, or explain why not. Never allows javascript:, data:, vbscript:, file:. */
export function checkLink(input: string, cfg: LinksConfig = {}): LinkCheck {
  const raw = input.trim().replace(/[\u0000-\u001f]/g, "");
  if (!raw) return { ok: false, reason: "empty" };
  if (raw.startsWith("#")) return raw.length > 1 ? { ok: true, href: raw, kind: "anchor" } : { ok: false, reason: "empty-anchor" };
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(raw.replace(/\s+/g, ""))?.[1]?.toLowerCase();
  if (scheme) {
    if (scheme === "http" || scheme === "https") { try { new URL(raw); return { ok: true, href: raw, kind: "web" }; } catch { return { ok: false, reason: "invalid-url" }; } }
    if (scheme === "mailto") return EMAIL.test(raw.slice(7).split("?")[0]) ? { ok: true, href: raw, kind: "email" } : { ok: false, reason: "invalid-email" };
    if (scheme === "tel") return PHONE.test(raw.slice(4)) ? { ok: true, href: "tel:" + raw.slice(4).replace(/[\s().-]/g, ""), kind: "tel" } : { ok: false, reason: "invalid-phone" };
    if (cfg.internalSchemes?.includes(scheme)) return { ok: true, href: raw, kind: "internal" };
    return { ok: false, reason: "scheme-not-allowed" };
  }
  if (raw.startsWith("/") || raw.startsWith("./") || raw.startsWith("../")) return { ok: true, href: raw, kind: "relative" };
  if (EMAIL.test(raw)) return { ok: true, href: "mailto:" + raw, kind: "email" };
  if (PHONE.test(raw) && /\d{6,}/.test(raw.replace(/\D/g, ""))) return { ok: true, href: "tel:" + raw.replace(/[\s().-]/g, ""), kind: "tel" };
  if (DOMAIN.test(raw)) return { ok: true, href: "https://" + raw, kind: "web" };
  return { ok: false, reason: "invalid-url" };
}

export type SetLinkOptions = { href: string; text?: string; title?: string | null; target?: "_blank" | null };
/** Expand a collapsed cursor inside a link to the whole link range. */
export function linkRangeAt(state: EditorState, pos = state.selection.from): { from: number; to: number; href: string } | null {
  const $p = state.doc.resolve(pos); const m = schema.marks.link.isInSet($p.marks()) ?? (pos > $p.start() ? schema.marks.link.isInSet(state.doc.resolve(pos - 1).marks()) : null);
  if (!m) return null;
  const parent = $p.parent; const start = $p.start(); let from = pos, to = pos;
  const has = (p: number, side: -1 | 1) => { const r = state.doc.resolve(p); const n = side < 0 ? r.nodeBefore : r.nodeAfter; return !!n && !!schema.marks.link.isInSet(n.marks) && m.eq(schema.marks.link.isInSet(n.marks)!); };
  while (from > start && has(from, -1)) from -= state.doc.resolve(from).nodeBefore!.nodeSize;
  while (to < start + parent.content.size && has(to, 1)) to += state.doc.resolve(to).nodeAfter!.nodeSize;
  return { from, to, href: m.attrs.href };
}

export function setLinkCommand(opts: SetLinkOptions, cfg: LinksConfig = {}) {
  return (state: EditorState, dispatch?: (tr: Transaction) => void): boolean => {
    const chk = checkLink(opts.href, cfg); if (!chk.ok) return false;
    let { from, to } = state.selection;
    const existing = state.selection.empty ? linkRangeAt(state) : null;
    if (existing) ({ from, to } = existing);
    if (from === to && !opts.text) return false;
    if (dispatch) {
      const mark = schema.marks.link.create({ href: chk.href, title: opts.title ?? null, target: opts.target === undefined ? cfg.defaultTarget ?? null : opts.target });
      const tr = state.tr;
      if (opts.text !== undefined && opts.text !== "" && (from === to || opts.text !== state.doc.textBetween(from, to))) {
        const marks = state.doc.resolve(from).marks().filter((m) => m.type !== schema.marks.link);
        tr.replaceWith(from, to, schema.text(opts.text, [...marks, mark]));
      } else { tr.removeMark(from, to, schema.marks.link); tr.addMark(from, to, mark); }
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

/** Open a link in a new tab without giving the page access to this window. Unsafe or in-page (#) links are refused. */
export function openLink(href: string, cfg: LinksConfig = {}): boolean {
  const c = checkLink(href, cfg); if (!c.ok || c.kind === "anchor") return false;
  const a = document.createElement("a"); a.href = c.href; a.rel = "noopener noreferrer"; if (c.kind !== "email" && c.kind !== "tel") a.target = "_blank";
  a.click(); return true;
}

/** The URL or email address that ends at `pos`, unless it is already linked. */
function linkableWordBefore(state: EditorState, pos: number, cfg: LinksConfig): { from: number; to: number; href: string } | null {
  const $p = state.doc.resolve(pos); if (!$p.parent.isTextblock || $p.parent.type.spec.code) return null;
  const text = $p.parent.textBetween(0, $p.parentOffset, undefined, "\ufffc");
  const word = text.slice(text.search(/[^\s\ufffc]*$/)); if (!word) return null;
  const stripped = word.replace(/[.,;:!?)\]]+$/, "");
  let href: string | null = null;
  if (URL_WORD.test(stripped)) { const c = checkLink(stripped, cfg); if (c.ok) href = c.href; }
  else if (EMAIL.test(stripped)) href = "mailto:" + stripped;
  if (!href) return null;
  const to = pos - (word.length - stripped.length), from = to - stripped.length;
  return state.doc.rangeHasMark(from, to, schema.marks.link) ? null : { from, to, href };
}
const URL_WORD = /^(?:https?:\/\/[^\s<>"']+|www\.[^\s<>"']+)$/i;
/** Auto-link a URL or email address when the user types a space or presses Enter after it. */
export function createAutolinkPlugin(cfg: LinksConfig) {
  return new Plugin({
    props: {
      handleKeyDown(view, e) {
        if (cfg.autolink === false || e.key !== "Enter" || e.isComposing || !view.editable || !view.state.selection.empty) return false;
        const w = linkableWordBefore(view.state, view.state.selection.from, cfg);
        if (w) view.dispatch(view.state.tr.addMark(w.from, w.to, schema.marks.link.create({ href: w.href, target: cfg.defaultTarget ?? null })));
        return false; // Enter itself is handled as usual
      },
    },
    appendTransaction(trs, _old, state) {
      if (cfg.autolink === false) return null;
      const tr = trs[trs.length - 1];
      if (!tr.docChanged || tr.getMeta("paste") || tr.getMeta("history$") || tr.steps.length !== 1) return null;
      const step = tr.steps[0];
      if (!(step instanceof ReplaceStep)) return null;
      const s = step as ReplaceStep & { from: number; slice: any };
      if (!/^[ \u00a0]$/.test(s.slice.content.textBetween(0, s.slice.content.size)) || state.selection.$from.parent.type.spec.code) return null;
      const w = linkableWordBefore(state, state.selection.from - 1, cfg); // up to the space just typed
      return w ? state.tr.addMark(w.from, w.to, schema.marks.link.create({ href: w.href, target: cfg.defaultTarget ?? null })).setMeta("addToHistory", true) : null;
    },
  });
}

/** Remove the link under the selection or, for a collapsed cursor, the whole link around it. */
export function removeLinkCommand(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  let { from, to } = state.selection;
  if (state.selection.empty) { const r = linkRangeAt(state); if (!r) return false; ({ from, to } = r); }
  else if (!state.doc.rangeHasMark(from, to, schema.marks.link)) return false;
  if (dispatch) dispatch(state.tr.removeMark(from, to, schema.marks.link));
  return true;
}
