export * from "./find"; export * from "./limits"; export * from "./painter"; export * from "./tasks"; export * from "./code"; export * from "./math"; export * from "./embeds"; export * from "./gallery"; export * from "./revisions"; export * from "./comments"; export * from "./track"; export * from "./permissions";
import type { EditorPlugin } from "@dev-usma-07/core";
import { findReplace } from "./find"; import { formatPainter } from "./painter"; import { tasks } from "./tasks"; import { codeHighlight } from "./code"; import { math, } from "./math"; import { embeds, embedCards, type EmbedOptions } from "./embeds"; import { gallery } from "./gallery"; import { wordLimit, type LimitOptions } from "./limits";

/** Everything at once: find/replace, format painter, checklists, code highlighting, math, embeds (+ optional limits). */
export function extras(o: { embeds?: EmbedOptions; limit?: LimitOptions; math?: Parameters<typeof math>[0] } = {}) {
  const find = findReplace(), painter = formatPainter();
  const list: EditorPlugin[] = [find, painter, tasks(), codeHighlight(), math(o.math), embeds(o.embeds), embedCards(o.embeds), gallery()];
  if (o.limit) list.push(wordLimit(o.limit));
  return { plugins: list, find, painter };
}

import { comments, type CommentStore } from "./comments"; import { trackChanges } from "./track"; import { revisions, type RevisionStore } from "./revisions";
/** Review tooling: comment threads, suggesting mode (track changes) and version history. Kept separate from extras() because it is opt-in per product. */
export function review(o: { author?: string; commentStore?: CommentStore; revisionStore?: RevisionStore; autoSnapshotMs?: number } = {}) {
  const c = comments({ store: o.commentStore }), t = trackChanges({ author: o.author }), r = revisions({ store: o.revisionStore, auto: o.autoSnapshotMs ? { everyMs: o.autoSnapshotMs } : undefined });
  return { plugins: [c, t, r] as EditorPlugin[], comments: c, track: t, revisions: r };
}
