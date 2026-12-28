// Pure URL recognition for rich link cards. Lives in schema so both the editor plugin and the HTML import pipeline can use it.
export type EmbedInfo = { url: string; provider: string; title: string; thumbnail: string | null };
const ID = /^[\w-]{6,15}$/;
const PROVIDER_LABEL: Record<string, string> = { youtube: "YouTube video", vimeo: "Vimeo video", loom: "Loom video", dailymotion: "Dailymotion video", wistia: "Wistia video", x: "Post on X" };
/**
 * Recognise a link and describe the card for it. Pure and offline: YouTube thumbnails are derived from the video id; other providers get a
 * title-only card unless the host supplies `resolve`. Returns null for anything that is not a plain https URL.
 */
export function detectEmbed(raw: string): EmbedInfo | null {
  let u: URL; try { u = new URL(raw.trim()); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password) return null;
  const h = u.hostname.toLowerCase().replace(/^(www|m)\./, ""); let provider = "link"; let thumbnail: string | null = null;
  if (h === "youtube.com" || h === "youtube-nocookie.com" || h === "youtu.be") {
    const seg = u.pathname.split("/").filter(Boolean);
    const id = h === "youtu.be" ? seg[0] : u.pathname === "/watch" ? u.searchParams.get("v") : ["embed", "shorts", "live", "v"].includes(seg[0]) ? seg[1] : null;
    if (id && ID.test(id)) { provider = "youtube"; thumbnail = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`; }
  } else if (h === "vimeo.com" || h === "player.vimeo.com") { if (/\/\d+/.test(u.pathname)) provider = "vimeo"; }
  else if (h === "loom.com") { if (/^\/(share|embed)\//.test(u.pathname)) provider = "loom"; }
  else if (h === "dailymotion.com" || h === "dai.ly") provider = "dailymotion";
  else if (h.endsWith("wistia.com") || h.endsWith("wistia.net")) provider = "wistia";
  else if (h === "x.com" || h === "twitter.com") { if (/\/status\/\d+/.test(u.pathname)) provider = "x"; }
  return { url: u.href, provider, title: PROVIDER_LABEL[provider] ?? h, thumbnail };
}
