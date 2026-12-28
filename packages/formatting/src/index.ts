import { toggleMark, setBlockType, wrapIn, lift } from "prosemirror-commands";
import { wrapInList, liftListItem, sinkListItem, splitListItemKeepMarks } from "prosemirror-schema-list";
import { type EditorState, type Transaction, TextSelection } from "prosemirror-state";
import type { Mark, MarkType, Node as PMNode } from "prosemirror-model";
import { schema } from "@dev-usma-07/schema";

export type Command = (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean;
const S = schema;

export const toggleBold: Command = toggleMark(S.marks.bold);
export const toggleItalic: Command = toggleMark(S.marks.italic);
export const toggleUnderline: Command = toggleMark(S.marks.underline);
export const toggleStrike: Command = toggleMark(S.marks.strike);
export const toggleSuperscript: Command = toggleMark(S.marks.sup);
export const toggleSubscript: Command = toggleMark(S.marks.sub);
export const toggleCode: Command = toggleMark(S.marks.code);

/** Merge `attrs` into the textStyle mark on every selected range (works for mixed selections and collapsed cursors via stored marks). */
export function setTextStyle(attrs: Partial<Record<"color" | "background" | "fontFamily" | "fontSize" | "letterSpacing" | "textTransform" | "doubleUnderline", string | null>>): Command {
  return (state, dispatch) => {
    const type = S.marks.textStyle;
    const { selection } = state;
    if (selection.empty) {
      if (dispatch) {
        const cur = type.isInSet(state.storedMarks ?? selection.$from.marks());
        const merged = { ...type.create().attrs, ...(cur?.attrs ?? {}), ...attrs };
        const rest = (state.storedMarks ?? selection.$from.marks()).filter((m) => m.type !== type);
        const hasAny = Object.values(merged).some((v) => v);
        dispatch(state.tr.setStoredMarks(hasAny ? [...rest, type.create(merged)] : rest));
      }
      return true;
    }
    if (dispatch) {
      const tr = state.tr;
      for (const r of selection.ranges) {
        state.doc.nodesBetween(r.$from.pos, r.$to.pos, (node, pos) => {
          if (!node.isInline) return true;
          const from = Math.max(pos, r.$from.pos), to = Math.min(pos + node.nodeSize, r.$to.pos);
          const cur = type.isInSet(node.marks);
          const merged = { ...type.create().attrs, ...(cur?.attrs ?? {}), ...attrs };
          tr.removeMark(from, to, type);
          if (Object.values(merged).some((v) => v)) tr.addMark(from, to, type.create(merged));
          return false;
        });
      }
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

export const setFontFamily = (v: string | null) => setTextStyle({ fontFamily: v });
export const setFontSize = (v: string | null) => setTextStyle({ fontSize: v });
export const setTextColor = (v: string | null) => setTextStyle({ color: v });
export const setHighlight = (v: string | null) => setTextStyle({ background: v });
export const setLetterSpacing = (v: string | null) => setTextStyle({ letterSpacing: v });

const BLOCKS = new Set(["paragraph", "heading"]);

export function setBlockAttrs(attrs: Record<string, any>): Command {
  return (state, dispatch) => {
    const { from, to } = state.selection;
    let ok = false;
    const tr = state.tr;
    state.doc.nodesBetween(from, to, (node, pos) => {
      if (BLOCKS.has(node.type.name)) { ok = true; tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs }); return false; }
      return true;
    });
    if (ok && dispatch) dispatch(tr.scrollIntoView());
    return ok;
  };
}

export const setAlign = (a: "left" | "center" | "right" | "justify" | null) => setBlockAttrs({ align: a });
export const setLineHeight = (v: string | null) => setBlockAttrs({ lineHeight: v });
export const setParagraphSpacing = (before: string | null, after: string | null) => setBlockAttrs({ marginTop: before, marginBottom: after });
export const setDirection = (d: "ltr" | "rtl" | null) => setBlockAttrs({ dir: d });
export const setParagraphBackground = (c: string | null) => setBlockAttrs({ background: c });
export const setFirstLineIndent = (v: string | null) => setBlockAttrs({ textIndent: v });

const INDENT_PX = 40;
const pxOf = (v: string | null) => (v && /px$/.test(v) ? parseFloat(v) : v && /pt$/.test(v) ? (parseFloat(v) * 4) / 3 : 0);
function shiftIndent(delta: number): Command {
  return (state, dispatch) => {
    const { from, to } = state.selection;
    const tr = state.tr; let ok = false;
    state.doc.nodesBetween(from, to, (node, pos) => {
      if (BLOCKS.has(node.type.name)) {
        ok = true;
        const next = Math.max(0, Math.round(pxOf(node.attrs.marginLeft) + delta));
        tr.setNodeMarkup(pos, undefined, { ...node.attrs, marginLeft: next ? next + "px" : null });
        return false;
      }
      return true;
    });
    if (ok && dispatch) dispatch(tr);
    return ok;
  };
}
/** Inside lists indent/outdent nest the item; elsewhere it shifts the left margin. */
export const indent: Command = (s, d) => sinkListItem(S.nodes.list_item)(s, d) || shiftIndent(INDENT_PX)(s, d);
/** Enter inside a list starts a new item (a new checklist item is unchecked); on an empty item the default Enter then leaves the list. */
export const splitList: Command = (s, d) => {
  const { $from } = s.selection; const li = $from.depth > 1 ? $from.node(-1) : null;
  return splitListItemKeepMarks(S.nodes.list_item, li?.type === S.nodes.list_item && li.attrs.checked ? { ...li.attrs, checked: false } : undefined)(s, d);
};
/** Shift+Enter: a line break inside the same paragraph, list item or cell. */
export const insertLineBreak: Command = (s, d) => {
  const { $from } = s.selection; if (!$from.parent.inlineContent) return false;
  const code = $from.parent.type.spec.code; if (!code && !$from.parent.canReplaceWith($from.index(), $from.index(), S.nodes.hard_break)) return false;
  if (d) { const marks = s.storedMarks ?? $from.marks(); d((code ? s.tr.insertText("\n") : s.tr.replaceSelectionWith(S.nodes.hard_break.create(null, null, marks), false).ensureMarks(marks)).scrollIntoView()); }
  return true;
};
export const outdent: Command = (s, d) => liftListItem(S.nodes.list_item)(s, d) || shiftIndent(-INDENT_PX)(s, d);

export const setHeading = (level: number): Command =>
  level === 0 ? setBlockType(S.nodes.paragraph) : setBlockType(S.nodes.heading, { level });

function toggleList(type: "bullet_list" | "ordered_list", attrs: Record<string, any> = {}): Command {
  return (state, dispatch) => {
    const { $from, $to } = state.selection;
    const range = $from.blockRange($to);
    if (range) {
      for (let d = range.depth; d >= 0; d--) {
        const n = $from.node(d);
        if (n.type.name === "bullet_list" || n.type.name === "ordered_list") {
          if (n.type.name === type) return liftListItem(S.nodes.list_item)(state, dispatch) || lift(state, dispatch);
          if (dispatch) dispatch(state.tr.setNodeMarkup($from.before(d), S.nodes[type], attrs));
          return true;
        }
      }
    }
    return wrapInList(S.nodes[type], attrs)(state, dispatch);
  };
}
export const toggleBulletList: Command = toggleList("bullet_list");
export const toggleOrderedList = (listStyle: string | null = null): Command => toggleList("ordered_list", listStyle ? { listStyle } : {});

/** Set marker style (e.g. lower-alpha, upper-roman, square) on the innermost enclosing list. */
export const setListStyle = (style: string | null): Command => (state, dispatch) => {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) {
    const n = $from.node(d);
    if (n.type.name === "bullet_list" || n.type.name === "ordered_list") {
      if (dispatch) dispatch(state.tr.setNodeMarkup($from.before(d), undefined, { ...n.attrs, listStyle: style }));
      return true;
    }
  }
  return false;
};
export const restartNumbering = (start = 1): Command => (state, dispatch) => {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) {
    const n = $from.node(d);
    if (n.type.name === "ordered_list") { if (dispatch) dispatch(state.tr.setNodeMarkup($from.before(d), undefined, { ...n.attrs, order: start })); return true; }
  }
  return false;
};

export const toggleBlockquote: Command = (state, dispatch) => {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === "blockquote") return lift(state, dispatch);
  return wrapIn(S.nodes.blockquote)(state, dispatch);
};
export const toggleCodeBlock: Command = (state, dispatch) =>
  state.selection.$from.parent.type.name === "code_block" ? setBlockType(S.nodes.paragraph)(state, dispatch) : setBlockType(S.nodes.code_block)(state, dispatch);
export const insertHorizontalRule: Command = (state, dispatch) => {
  if (dispatch) dispatch(state.tr.replaceSelectionWith(S.nodes.horizontal_rule.create()).scrollIntoView());
  return true;
};

export const insertLink = (href: string, title?: string): Command => (state, dispatch) => {
  if (state.selection.empty) return false;
  if (dispatch) dispatch(state.tr.addMark(state.selection.from, state.selection.to, S.marks.link.create({ href, title: title ?? null })));
  return true;
};
export const removeLink: Command = (state, dispatch) => {
  const { from, to, empty, $from } = state.selection;
  let a = from, b = to;
  if (empty) { const m = S.marks.link.isInSet($from.marks()); if (!m) return false; const start = $from.start(); let pos = $from.pos; while (pos > start && S.marks.link.isInSet(state.doc.resolve(pos - 1).marks())) pos--; a = pos; pos = $from.pos; const end = $from.end(); while (pos < end && S.marks.link.isInSet(state.doc.resolve(pos + 1).marks())) pos++; b = pos; }
  if (dispatch) dispatch(state.tr.removeMark(a, b, S.marks.link));
  return true;
};

/** Remove inline marks and block formatting from the selection. */
export const clearFormatting: Command = (state, dispatch) => {
  const { from, to } = state.selection;
  if (dispatch) {
    const tr = state.tr;
    for (const name of Object.keys(S.marks)) if (name !== "comment" && name !== "suggestion") tr.removeMark(from, to, S.marks[name]); // review marks are not formatting
    state.doc.nodesBetween(from, to, (n, pos) => {
      if (BLOCKS.has(n.type.name)) tr.setNodeMarkup(pos, n.type === S.nodes.heading ? S.nodes.paragraph : undefined, { ...(n.type === S.nodes.heading ? {} : n.attrs), align: null, marginLeft: null, textIndent: null, lineHeight: null, marginTop: null, marginBottom: null, dir: null, background: null });
      return true;
    });
    tr.setStoredMarks([]);
    dispatch(tr);
  }
  return true;
};

export function changeCase(mode: "upper" | "lower" | "title"): Command {
  return (state, dispatch) => {
    const { from, to, empty } = state.selection;
    if (empty) return false;
    if (dispatch) {
      const tr = state.tr;
      state.doc.nodesBetween(from, to, (node, pos) => {
        if (!node.isText) return true;
        const a = Math.max(pos, from), b = Math.min(pos + node.nodeSize, to);
        const t = node.text!.slice(a - pos, b - pos);
        const r = mode === "upper" ? t.toUpperCase() : mode === "lower" ? t.toLowerCase() : t.toLowerCase().replace(/(^|[\s\-(])(\p{L})/gu, (_, s, c) => s + c.toUpperCase());
        if (r !== t) tr.replaceWith(tr.mapping.map(a), tr.mapping.map(b), S.text(r, node.marks));
        return false;
      });
      dispatch(tr);
    }
    return true;
  };
}

export function insertText(text: string): Command {
  return (state, dispatch) => { if (dispatch) dispatch(state.tr.insertText(text)); return true; };
}

export type ActiveState = {
  bold: boolean; italic: boolean; underline: boolean; strike: boolean; sup: boolean; sub: boolean; code: boolean; link: string | null;
  color: string | null | "mixed"; background: string | null | "mixed"; fontFamily: string | null | "mixed"; fontSize: string | null | "mixed";
  align: string | null; heading: number; list: "bullet" | "ordered" | null; inTable: boolean; blockquote: boolean; lineHeight: string | null;
};

/** Accurately reflect the selection; returns "mixed" where the selection covers differing values. */
export function activeState(state: EditorState): ActiveState {
  const { selection, doc } = state;
  const has = (t: MarkType) => {
    if (selection.empty) return !!t.isInSet(state.storedMarks ?? selection.$from.marks());
    return doc.rangeHasMark(selection.from, selection.to, t);
  };
  const styleVals = (key: string) => {
    const set = new Set<string | null>();
    if (selection.empty) { const m = S.marks.textStyle.isInSet(state.storedMarks ?? selection.$from.marks()); set.add(m?.attrs[key] ?? null); }
    else doc.nodesBetween(selection.from, selection.to, (n) => { if (n.isText) { const m = S.marks.textStyle.isInSet(n.marks); set.add(m?.attrs[key] ?? null); } });
    return set.size > 1 ? "mixed" as const : [...set][0] ?? null;
  };
  let align: string | null = null, heading = 0, list: ActiveState["list"] = null, inTable = false, blockquote = false, lineHeight: string | null = null;
  const $f = selection.$from;
  for (let d = $f.depth; d >= 0; d--) {
    const n = $f.node(d);
    if (BLOCKS.has(n.type.name) && align === null && d === $f.depth) { align = n.attrs.align; lineHeight = n.attrs.lineHeight; if (n.type.name === "heading") heading = n.attrs.level; }
    if (!list && n.type.name === "bullet_list") list = "bullet";
    if (!list && n.type.name === "ordered_list") list = "ordered";
    if (n.type.spec.tableRole === "cell" || n.type.spec.tableRole === "header_cell") inTable = true;
    if (n.type.name === "blockquote") blockquote = true;
  }
  const link = (() => { const m = S.marks.link.isInSet(selection.empty ? $f.marks() : $f.marks()); return m ? (m.attrs.href as string) : null; })();
  return {
    bold: has(S.marks.bold), italic: has(S.marks.italic), underline: has(S.marks.underline), strike: has(S.marks.strike),
    sup: has(S.marks.sup), sub: has(S.marks.sub), code: has(S.marks.code), link,
    color: styleVals("color"), background: styleVals("background"), fontFamily: styleVals("fontFamily"), fontSize: styleVals("fontSize"),
    align, heading, list, inTable, blockquote, lineHeight,
  };
}
export type { Mark, PMNode, TextSelection };
