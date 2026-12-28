import type { EditorState, Transaction } from "prosemirror-state";
import type { Node as PMNode } from "prosemirror-model";
import {
  addRowBefore, addRowAfter, addColumnBefore, addColumnAfter, deleteRow, deleteColumn, deleteTable, mergeCells, splitCell,
  goToNextCell, toggleHeaderRow, toggleHeaderColumn, setCellAttr, selectedRect, TableMap, CellSelection, isInTable, findTable as _ft,
} from "prosemirror-tables";
import { schema } from "@dev-usma-07/schema";

export type Command = (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean;
export { addRowBefore, addRowAfter, addColumnBefore, addColumnAfter, deleteRow, deleteColumn, deleteTable, mergeCells, splitCell, goToNextCell, toggleHeaderRow, toggleHeaderColumn, isInTable, CellSelection };

export type TableOptions = { rows: number; cols: number; headerRow?: boolean; width?: string | null; border?: string | null; cellWidth?: number };

export function createTable(o: TableOptions): PMNode {
  const { rows, cols } = o;
  if (rows < 1 || cols < 1 || rows * cols > 100000) throw new RangeError("Invalid table size");
  const border = o.border === undefined ? "1px solid #000000" : o.border;
  const cell = (header: boolean) => (header ? schema.nodes.table_header : schema.nodes.table_cell).createAndFill({
    borderTop: border, borderRight: border, borderBottom: border, borderLeft: border, padding: "4px 6px",
    colwidth: o.cellWidth ? [o.cellWidth] : null,
  })!;
  const trs = Array.from({ length: rows }, (_, r) => schema.nodes.table_row.create(null, Array.from({ length: cols }, () => cell(!!o.headerRow && r === 0))));
  return schema.nodes.table.create({ width: o.width ?? null }, trs);
}
export const insertTable = (o: TableOptions): Command => (state, dispatch) => {
  if (dispatch) {
    const t = createTable(o);
    const tr = state.tr.replaceSelectionWith(t);
    dispatch(tr.scrollIntoView());
  }
  return true;
};

const cellsOfSelection = (state: EditorState) => {
  const rect = selectedRect(state);
  const ids = rect.map.cellsInRect(rect);
  return { rect, ids };
};

export const setCellBackground = (c: string | null): Command => setCellAttr("background", c);
export const setCellVerticalAlign = (v: "top" | "middle" | "bottom" | null): Command => setCellAttr("vAlign", v);
export const setCellHorizontalAlign = (v: "left" | "center" | "right" | "justify" | null): Command => setCellAttr("hAlign", v);
export const setCellPadding = (v: string | null): Command => setCellAttr("padding", v);
export const setCellHeight = (v: string | null): Command => setCellAttr("height", v);

export type BorderTarget = "all" | "outer" | "inner" | "top" | "right" | "bottom" | "left" | "none";
/** Set (or remove with border=null) borders on selected cells. Shared edges inside the selection are kept consistent. */
export const setCellBorders = (target: BorderTarget, border: string | null): Command => (state, dispatch) => {
  if (!isInTable(state)) return false;
  if (dispatch) {
    const { rect, ids } = cellsOfSelection(state);
    const tr = state.tr;
    const val = border ?? "none";
    const patch = new Map<number, Record<string, string>>();
    const put = (pos: number, side: string, v: string) => patch.set(pos, { ...(patch.get(pos) ?? {}), ["border" + side]: v });
    for (const pos of ids) {
      const r = rect.map.findCell(pos);
      const top = r.top === rect.top, bottom = r.bottom === rect.bottom, left = r.left === rect.left, right = r.right === rect.right;
      const sides: string[] = [];
      if (target === "all" || target === "none") sides.push("Top", "Right", "Bottom", "Left");
      if (target === "outer") { if (top) sides.push("Top"); if (bottom) sides.push("Bottom"); if (left) sides.push("Left"); if (right) sides.push("Right"); }
      if (target === "inner") { if (!top) sides.push("Top"); if (!bottom) sides.push("Bottom"); if (!left) sides.push("Left"); if (!right) sides.push("Right"); }
      if (["top", "right", "bottom", "left"].includes(target)) {
        const S = target[0].toUpperCase() + target.slice(1);
        if ((S === "Top" && top) || (S === "Bottom" && bottom) || (S === "Left" && left) || (S === "Right" && right)) sides.push(S);
      }
      const v = target === "none" ? "none" : val;
      for (const s of sides) {
        put(pos, s, v);
        // mirror onto the neighbour inside the table so border-collapse cannot hide the change
        const map = rect.map;
        const nb = s === "Top" && r.top > 0 ? map.map[(r.top - 1) * map.width + r.left]
          : s === "Bottom" && r.bottom < map.height ? map.map[r.bottom * map.width + r.left]
          : s === "Left" && r.left > 0 ? map.map[r.top * map.width + r.left - 1]
          : s === "Right" && r.right < map.width ? map.map[r.top * map.width + r.right] : null;
        const opp = { Top: "Bottom", Bottom: "Top", Left: "Right", Right: "Left" }[s]!;
        if (nb != null) put(nb, opp, v);
      }
    }
    for (const [pos, attrs] of patch) {
      const abs = rect.tableStart + pos;
      const node = tr.doc.nodeAt(abs);
      if (node) tr.setNodeMarkup(abs, undefined, { ...node.attrs, ...attrs });
    }
    dispatch(tr);
  }
  return true;
};

function setNodeAttrsAt(state: EditorState, dispatch: ((tr: Transaction) => void) | undefined, find: (rect: ReturnType<typeof selectedRect>) => { pos: number; node: PMNode }[], attrs: Record<string, any>) {
  if (!isInTable(state)) return false;
  if (dispatch) {
    const tr = state.tr;
    for (const { pos, node } of find(selectedRect(state))) tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs });
    dispatch(tr);
  }
  return true;
}
export const setTableAttrs = (attrs: Record<string, any>): Command => (s, d) => setNodeAttrsAt(s, d, (r) => [{ pos: r.tableStart - 1, node: r.table }], attrs);
export const setRowAttrs = (attrs: Record<string, any>): Command => (s, d) => setNodeAttrsAt(s, d, (r) => {
  const out: { pos: number; node: PMNode }[] = [];
  for (let row = r.top; row < r.bottom; row++) { let pos = r.tableStart; for (let i = 0; i < row; i++) pos += r.table.child(i).nodeSize; out.push({ pos, node: r.table.child(row) }); }
  return out;
}, attrs);
export const setRowBackground = (c: string | null) => setRowAttrs({ background: c });

/** Apply alternating background colours to body rows (static values, serialised into the content). */
export const applyStripes = (even: string | null, odd: string | null): Command => (state, dispatch) => {
  if (!isInTable(state)) return false;
  if (dispatch) {
    const { table, tableStart } = selectedRect(state);
    const tr = state.tr; let pos = tableStart;
    table.forEach((row, _o, i) => { tr.setNodeMarkup(pos, undefined, { ...row.attrs, background: i % 2 === 0 ? even : odd }); pos += row.nodeSize; });
    dispatch(tr);
  }
  return true;
};

export const duplicateRow: Command = (state, dispatch) => {
  if (!isInTable(state)) return false;
  if (dispatch) {
    const rect = selectedRect(state); let pos = rect.tableStart;
    for (let i = 0; i <= rect.top; i++) pos += rect.table.child(i).nodeSize;
    dispatch(state.tr.insert(pos, rect.table.child(rect.top).copy(rect.table.child(rect.top).content)));
  }
  return true;
};

export const selectTable: Command = (state, dispatch) => {
  if (!isInTable(state)) return false;
  if (dispatch) {
    const { map, tableStart } = selectedRect(state);
    const sel = CellSelection.create(state.doc, tableStart + map.map[0], tableStart + map.map[map.map.length - 1]);
    dispatch(state.tr.setSelection(sel));
  }
  return true;
};

/** Grid integrity: rectangular, spans in range. Empty array means valid. */
export function tableProblems(table: PMNode): string[] {
  const out: string[] = [];
  const map = TableMap.get(table);
  (map.problems ?? []).forEach((p) => out.push(p.type));
  table.descendants((n) => { if (n.attrs && (n.attrs.colspan < 1 || n.attrs.rowspan < 1)) out.push("invalid-span"); return n.type.name === "table" ? false : true; });
  return out;
}
export const findTable = _ft;

// ---- Phase 9: structure editing ------------------------------------------------------------------------------------
import { Fragment } from "prosemirror-model";
import { TextSelection } from "prosemirror-state";
const plainTable = (table: PMNode) => { let ok = true; table.descendants((n) => { if ((n.type.name === "table_cell" || n.type.name === "table_header") && (n.attrs.colspan > 1 || n.attrs.rowspan > 1)) ok = false; return n.type.name !== "table_cell" && n.type.name !== "table_header" ? ok : false; }); return ok; };

/** Move the selected row up (-1) or down (+1). Refused (returns false) when a row involved contains vertically merged cells, since swapping would corrupt the grid. */
export const moveRow = (dir: -1 | 1): Command => (state, dispatch) => {
  if (!isInTable(state)) return false;
  const rect = selectedRect(state); if (rect.bottom - rect.top !== 1) return false;
  const a = rect.top, b = a + dir; if (b < 0 || b >= rect.table.childCount) return false;
  let merged = false; for (const i of [a, b]) rect.table.child(i).forEach((c) => { if (c.attrs.rowspan > 1) merged = true; });
  if (merged) return false;
  if (dispatch) {
    const rows: PMNode[] = []; rect.table.forEach((r) => rows.push(r)); [rows[a], rows[b]] = [rows[b], rows[a]];
    const start = rect.tableStart - 1; const tr = state.tr.replaceWith(start, start + rect.table.nodeSize, rect.table.copy(Fragment.from(rows)));
    let pos = rect.tableStart; for (let i = 0; i < b; i++) pos += rows[i].nodeSize;
    dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 2))).scrollIntoView());
  }
  return true;
};

/** Move the selected column left (-1) or right (+1). Only for tables without merged cells (otherwise returns false). */
export const moveColumn = (dir: -1 | 1): Command => (state, dispatch) => {
  if (!isInTable(state)) return false;
  const rect = selectedRect(state); if (rect.right - rect.left !== 1 || !plainTable(rect.table)) return false;
  const a = rect.left, b = a + dir; if (b < 0 || b >= rect.map.width) return false;
  if (dispatch) {
    const rows: PMNode[] = [];
    rect.table.forEach((row) => { const cells: PMNode[] = []; row.forEach((c) => cells.push(c)); [cells[a], cells[b]] = [cells[b], cells[a]]; rows.push(row.copy(Fragment.from(cells))); });
    const start = rect.tableStart - 1; const tr = state.tr.replaceWith(start, start + rect.table.nodeSize, rect.table.copy(Fragment.from(rows)));
    let pos = rect.tableStart; for (let i = 0; i < rect.top; i++) pos += rows[i].nodeSize; pos += 1; for (let i = 0; i < b; i++) pos += rows[rect.top].child(i).nodeSize;
    dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1))).scrollIntoView());
  }
  return true;
};

/** Set (or clear with null) the pixel width of the selected column(s). Works with merged cells (only the spanned column's slot is changed). */
export const setColumnWidth = (width: number | null): Command => (state, dispatch) => {
  if (!isInTable(state)) return false;
  if (width !== null && !(width >= 20 && width <= 2000)) return false;
  const rect = selectedRect(state);
  if (dispatch) {
    const tr = state.tr; const seen = new Set<number>();
    for (let col = rect.left; col < rect.right; col++) {
      for (const pos of rect.map.cellsInRect({ left: col, right: col + 1, top: 0, bottom: rect.map.height })) {
        if (seen.has(pos) && false) continue; const abs = rect.tableStart + pos; const node = tr.doc.nodeAt(abs); if (!node) continue;
        const first = rect.map.colCount(pos); const cw: number[] = Array.isArray(node.attrs.colwidth) ? [...node.attrs.colwidth] : new Array(node.attrs.colspan).fill(0);
        cw[col - first] = width ?? 0; seen.add(pos);
        tr.setNodeMarkup(abs, undefined, { ...node.attrs, colwidth: cw.every((x) => !x) ? null : cw });
      }
    }
    dispatch(tr);
  }
  return true;
};

export type TablePreset = "plain" | "grid" | "banded" | "minimal";
export const TABLE_PRESETS: TablePreset[] = ["plain", "grid", "banded", "minimal"];
/** One-click table styles, written as ordinary cell/row attributes (so they export everywhere): plain = no borders/shading, grid = black grid, banded = light grid + striped rows + tinted header, minimal = horizontal rules only. */
export const applyTablePreset = (name: TablePreset): Command => (state, dispatch) => {
  if (!isInTable(state) || !TABLE_PRESETS.includes(name)) return false;
  if (dispatch) {
    const { table, tableStart } = selectedRect(state); const tr = state.tr;
    const line = (c: string) => `1px solid ${c}`;
    const border = (isHeader: boolean) => name === "plain" ? { borderTop: "none", borderRight: "none", borderBottom: "none", borderLeft: "none" }
      : name === "grid" ? { borderTop: line("#111827"), borderRight: line("#111827"), borderBottom: line("#111827"), borderLeft: line("#111827") }
      : name === "banded" ? { borderTop: line("#e5e7eb"), borderRight: line("#e5e7eb"), borderBottom: line("#e5e7eb"), borderLeft: line("#e5e7eb") }
      : { borderTop: "none", borderRight: "none", borderBottom: line(isHeader ? "#111827" : "#e5e7eb"), borderLeft: "none" };
    let rpos = tableStart;
    table.forEach((row, _o, ri) => {
      let cpos = rpos + 1; const body = !(row.firstChild?.type.name === "table_header");
      row.forEach((cell) => {
        const header = cell.type.name === "table_header";
        tr.setNodeMarkup(cpos, undefined, { ...cell.attrs, ...border(header), background: name === "banded" && header ? "#eef2ff" : null });
        cpos += cell.nodeSize;
      });
      tr.setNodeMarkup(rpos, undefined, { ...row.attrs, background: name === "banded" && body && ri % 2 === 1 ? "#f9fafb" : null });
      rpos += row.nodeSize;
    });
    dispatch(tr);
  }
  return true;
};
