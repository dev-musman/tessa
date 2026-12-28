import { Plugin, PluginKey, TextSelection, type EditorState } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { schema } from "@dev-usma-07/schema";
import { isSafeUrl } from "@dev-usma-07/sanitization";

export type MentionEntity = {
  id: string; type: string; label: string; url?: string | null; username?: string; avatar?: string; designation?: string; department?: string; metadata?: Record<string, unknown> | null;
  /** For command-style triggers (e.g. "/"): run instead of inserting a mention. */
  action?: string;
};
export type SearchContext = { signal: AbortSignal; trigger: string; cursor: string | null; pageSize: number };
export type SearchResult = MentionEntity[] | { items: MentionEntity[]; nextCursor?: string | null };
export type MentionTrigger = {
  character: string; entityType: string;
  search: (query: string, ctx: SearchContext) => Promise<SearchResult> | SearchResult;
  debounceMs?: number; minQuery?: number; pageSize?: number; allowSpaces?: boolean;
  /** Override insertion (slash commands etc.). The trigger text is already removed when this runs. */
  onSelect?: (entity: MentionEntity) => void;
};
export type MentionsConfig = { enabled?: boolean; triggers: MentionTrigger[]; emptyText?: string };

export type MentionState = {
  open: boolean; trigger: MentionTrigger | null; query: string; from: number; to: number;
  items: MentionEntity[]; loading: boolean; loadingMore: boolean; error: string | null; hasMore: boolean; selected: number; searched: boolean;
};
const CLOSED: MentionState = { open: false, trigger: null, query: "", from: 0, to: 0, items: [], loading: false, loadingMore: false, error: null, hasMore: false, selected: 0, searched: false };

type Active = { trigger: MentionTrigger; from: number; to: number; query: string };
export const mentionKey = new PluginKey<{ active: Active | null; dismissedFrom: number }>("ue-mentions");

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");

/** Find an open trigger immediately before the cursor in the current textblock. */
export function detectTrigger(state: EditorState, triggers: MentionTrigger[]): Active | null {
  const sel = state.selection;
  if (!(sel instanceof TextSelection) || !sel.empty) return null;
  const $p = sel.$from;
  if (!$p.parent.isTextblock || $p.parent.type.spec.code) return null;
  const before = $p.parent.textBetween(0, $p.parentOffset, undefined, "￼");
  for (const t of triggers) {
    const re = new RegExp(`(?:^|[\\s\\ufffc(])${escRe(t.character)}([^\\s${escRe(t.character)}\\ufffc]*${t.allowSpaces ? "(?:\\s[^\\s\\ufffc]+)*" : ""})$`, "u");
    const m = re.exec(before);
    if (m) { const len = t.character.length + m[1].length; return { trigger: t, query: m[1], from: $p.pos - len, to: $p.pos }; }
  }
  return null;
}

export class MentionController {
  private state: MentionState = CLOSED;
  private listeners = new Set<(s: MentionState) => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private abort: AbortController | null = null;
  private lastKey = ""; private cursor: string | null = null; private generation = 0;
  constructor(private cfg: MentionsConfig, private getView: () => EditorView | null) {}

  getState() { return this.state; }
  subscribe(fn: (s: MentionState) => void) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private set(p: Partial<MentionState>) { this.state = { ...this.state, ...p }; this.listeners.forEach((l) => l(this.state)); }

  /** Called from the plugin view on every editor update. */
  sync(active: Active | null) {
    if (!active) { if (this.state.open) this.close(); return; }
    const key = active.trigger.character + "\u0000" + active.query;
    this.set({ open: true, trigger: active.trigger, query: active.query, from: active.from, to: active.to });
    if (key === this.lastKey) return;
    this.lastKey = key; this.cursor = null;
    this.schedule(active, false);
  }
  private schedule(active: Active, more: boolean) {
    if (this.timer) clearTimeout(this.timer);
    this.abort?.abort();
    const t = active.trigger; const gen = ++this.generation;
    if (!more) this.set({ loading: true, error: null, items: this.state.items, selected: 0 });
    else this.set({ loadingMore: true });
    const run = async () => {
      if ((t.minQuery ?? 0) > active.query.length) { this.set({ loading: false, items: [], hasMore: false, searched: false }); return; }
      const ac = (this.abort = new AbortController());
      try {
        const r = await t.search(active.query, { signal: ac.signal, trigger: t.character, cursor: more ? this.cursor : null, pageSize: t.pageSize ?? 10 });
        if (gen !== this.generation || ac.signal.aborted) return; // stale
        const items = Array.isArray(r) ? r : r.items; const next = Array.isArray(r) ? null : r.nextCursor ?? null;
        this.cursor = next;
        this.set({ items: more ? [...this.state.items, ...items] : items, loading: false, loadingMore: false, hasMore: !!next, error: null, searched: true, selected: more ? this.state.selected : 0 });
      } catch (e) {
        if (gen !== this.generation || ac.signal.aborted) return;
        this.set({ loading: false, loadingMore: false, error: e instanceof Error ? e.message : "Search failed", items: more ? this.state.items : [], searched: true });
      }
    };
    if (more) void run(); else this.timer = setTimeout(run, t.debounceMs ?? 150);
  }
  loadMore() { const v = this.getView(); const s = this.state; if (!v || !s.open || !s.hasMore || s.loadingMore || !s.trigger) return; this.schedule({ trigger: s.trigger, from: s.from, to: s.to, query: s.query }, true); }
  move(d: 1 | -1) { const n = this.state.items.length; if (n) this.set({ selected: (this.state.selected + d + n) % n }); }
  close() { if (this.timer) clearTimeout(this.timer); this.abort?.abort(); this.generation++; this.lastKey = ""; this.set({ ...CLOSED }); }
  /** Dismiss and stay closed until the cursor leaves this trigger. */
  dismiss() { const v = this.getView(); if (v && this.state.open) v.dispatch(v.state.tr.setMeta(mentionKey, { dismiss: this.state.from })); this.close(); }
  select(i = this.state.selected): MentionEntity | null {
    const v = this.getView(); const s = this.state; const e = s.items[i];
    if (!v || !s.open || !e || !s.trigger) return null;
    const trig = s.trigger; const { from, to } = s;
    this.close();
    if (trig.onSelect || e.action) {
      v.dispatch(v.state.tr.delete(from, to)); trig.onSelect?.(e); v.focus(); return e;
    }
    insertMentionAt(v, e, trig, from, to); v.focus();
    return e;
  }
}

export function makeMentionNode(e: MentionEntity, trigger: string, entityType?: string) {
  const url = e.url && isSafeUrl(e.url, "link") ? e.url : null;
  const meta: Record<string, unknown> = { ...(e.metadata ?? {}) };
  for (const k of ["username", "designation", "department"] as const) if (e[k]) meta[k] = e[k];
  return schema.nodes.mention.create({ id: String(e.id), entityType: entityType ?? e.type, label: e.label, url, trigger, metadata: Object.keys(meta).length ? meta : null });
}
export function insertMentionAt(view: EditorView, e: MentionEntity, trig: MentionTrigger | { character: string; entityType: string }, from: number, to: number) {
  const node = makeMentionNode(e, trig.character, e.type || trig.entityType);
  const tr = view.state.tr.replaceWith(from, to, [node, schema.text(" ")]);
  tr.setSelection(TextSelection.near(tr.doc.resolve(from + node.nodeSize + 1)));
  view.dispatch(tr.scrollIntoView().setMeta("mention", true));
}

export function createMentionPlugin(cfg: MentionsConfig, controller: MentionController) {
  const triggers = cfg.triggers;
  return new Plugin({
    key: mentionKey,
    state: {
      init: () => ({ active: null as Active | null, dismissedFrom: -1 }),
      apply(tr, prev, _old, state) {
        let dismissed = prev.dismissedFrom;
        const meta = tr.getMeta(mentionKey); if (meta?.dismiss != null) dismissed = meta.dismiss;
        else if (dismissed >= 0 && tr.docChanged) dismissed = tr.mapping.map(dismissed);
        let active = detectTrigger(state, triggers);
        if (!active) dismissed = -1; // left the trigger: re-arm
        else if (active.from === dismissed) active = null;
        return { active, dismissedFrom: dismissed };
      },
    },
    props: {
      handleKeyDown(_v, e) {
        const s = controller.getState();
        if (!s.open) return false;
        if (e.key === "ArrowDown") { controller.move(1); return true; }
        if (e.key === "ArrowUp") { controller.move(-1); return true; }
        if (e.key === "Escape") { controller.dismiss(); return true; }
        if ((e.key === "Enter" || e.key === "Tab") && s.items.length) { return !!controller.select(); }
        return false;
      },
    },
    view() {
      return {
        update(view) { controller.sync(mentionKey.getState(view.state)?.active ?? null); },
        destroy() { controller.close(); },
      };
    },
  });
}
