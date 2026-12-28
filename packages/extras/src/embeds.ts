import { NodeSelection } from "prosemirror-state";
import type { EditorPlugin } from "@dev-usma-07/core";
import { detectEmbed, type EmbedInfo } from "@dev-usma-07/schema";

export type EmbedOptions = { /** Hostnames embeds may point to (exact or "*.example.com"). Empty/undefined = any https host. */ allowedHosts?: string[] };
export type EmbedResult = { ok: true } | { ok: false; reason: string };

export function checkEmbedUrl(raw: string, o: EmbedOptions = {}): EmbedResult {
  let u: URL; try { u = new URL(raw.trim()); } catch { return { ok: false, reason: "Not a valid URL" }; }
  if (u.protocol !== "https:") return { ok: false, reason: "Only https:// media URLs are allowed" };
  if (u.username || u.password) return { ok: false, reason: "URLs with credentials are not allowed" };
  if (o.allowedHosts?.length && !o.allowedHosts.some((h) => (h.startsWith("*.") ? u.hostname.endsWith(h.slice(1)) : u.hostname === h))) return { ok: false, reason: `Host ${u.hostname} is not on the allow-list` };
  return { ok: true };
}

/** Native <video>/<audio> embeds. Always preload="none" and no autoplay, so nothing is fetched until the reader presses play; only https URLs (optionally host allow-listed). Commands: insertVideo/insertAudio {src,title}. */
export function embeds(o: EmbedOptions = {}): EditorPlugin & { check(url: string): EmbedResult } {
  return {
    name: "embeds", version: "0.1.0", check: (u) => checkEmbedUrl(u, o),
    initialize(ctx) {
      const ins = (kind: "video" | "audio") => (p: any) => {
        if (typeof p?.src !== "string" || !checkEmbedUrl(p.src, o).ok) return false;
        const v = ctx.editor.view; const n = v.state.schema.nodes[kind].create({ src: new URL(p.src.trim()).href, title: String(p.title ?? "").slice(0, 200) });
        const sel = v.state.selection; // never overwrite a selected embed: insert after it
        const tr = sel instanceof NodeSelection && sel.node.isBlock ? v.state.tr.insert(sel.to, n) : v.state.tr.replaceSelectionWith(n);
        v.dispatch(tr.scrollIntoView()); return true;
      };
      ctx.registerCommand("insertVideo", ins("video")); ctx.registerCommand("insertAudio", ins("audio"));
    },
  };
}

export type EmbedCardOptions = EmbedOptions & {
  /** Optional host lookup (e.g. your oEmbed/Embedly endpoint behind your backend) to fill in the real title/thumbnail. Failures keep the offline card. */
  resolve?: (url: string, provider: string) => Promise<{ title?: string; thumbnail?: string | null } | null | undefined>;
};
/**
 * Embedly-style rich link cards. The card is a thumbnail + title that links to the page, built from plain inline-styled HTML so it survives
 * email clients (which strip <iframe>). Command: insertEmbed {url, title?, thumbnail?}. API: check(url), detect(url).
 */
export function embedCards(o: EmbedCardOptions = {}): EditorPlugin & { check(url: string): EmbedResult; detect(url: string): EmbedInfo | null } {
  return {
    name: "embed-cards", version: "0.1.0", check: (u) => checkEmbedUrl(u, o), detect: (u) => detectEmbed(u),
    initialize(ctx) {
      ctx.registerCommand("insertEmbed", (p: any) => {
        if (typeof p?.url !== "string" || !checkEmbedUrl(p.url, o).ok) return false;
        const info = detectEmbed(p.url); if (!info) return false;
        const thumb = typeof p.thumbnail === "string" && /^https:\/\//i.test(p.thumbnail) ? p.thumbnail : info.thumbnail;
        const title = String(p.title ?? "").trim().slice(0, 200) || info.title;
        const v = ctx.editor.view; const n = v.state.schema.nodes.embed.create({ url: info.url, provider: info.provider, title, thumbnail: thumb });
        const sel = v.state.selection;
        v.dispatch((sel instanceof NodeSelection && sel.node.isBlock ? v.state.tr.insert(sel.to, n) : v.state.tr.replaceSelectionWith(n)).scrollIntoView());
        if (o.resolve && !String(p.title ?? "").trim()) void Promise.resolve(o.resolve(info.url, info.provider)).then((r) => {
          if (!r || (ctx.editor as any).destroyed) return;
          const ev = ctx.editor.view; let at = -1; ev.state.doc.descendants((nd, pos) => { if (at < 0 && nd.type.name === "embed" && nd.attrs.url === info.url && nd.attrs.title === title) at = pos; return at < 0; });
          if (at < 0) return;
          const t2 = r.thumbnail && /^https:\/\//i.test(r.thumbnail) ? r.thumbnail : thumb;
          ev.dispatch(ev.state.tr.setNodeMarkup(at, undefined, { ...ev.state.doc.nodeAt(at)!.attrs, title: (r.title ?? "").trim().slice(0, 200) || title, thumbnail: t2 }));
        }, () => { /* keep the offline card */ });
        return true;
      });
    },
  };
}
