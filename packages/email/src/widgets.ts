export type ButtonOptions = { href: string; label: string; background?: string; color?: string; width?: number; height?: number; radius?: number; fontFamily?: string; fontSize?: number };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const HEX = /^#[0-9a-f]{3,8}$/i;
/** "Bulletproof" button: padded <a> in a table for modern clients + VML roundrect for Outlook (conditional comment). The page needs xmlns:v on <html> for VML. */
export function bulletproofButton(o: ButtonOptions): string {
  const bg = HEX.test(o.background ?? "") ? o.background! : "#2563eb", color = HEX.test(o.color ?? "") ? o.color! : "#ffffff";
  const w = o.width ?? 200, h = o.height ?? 44, r = o.radius ?? 6, font = (o.fontFamily ?? "Arial, sans-serif").replace(/[^\w ,'-]/g, ""), fs = o.fontSize ?? 16;
  if (!/^(https?:|mailto:)/i.test(o.href)) throw new Error("Button href must be http(s) or mailto");
  const arc = Math.round((r / Math.min(w, h)) * 100);
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0"><tr><td align="center" bgcolor="${bg}" style="border-radius:${r}px;background-color:${bg}">` +
    `<!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" href="${esc(o.href)}" style="height:${h}px;v-text-anchor:middle;width:${w}px" arcsize="${arc}%" stroke="f" fillcolor="${bg}"><w:anchorlock/><center style="color:${color};font-family:${font};font-size:${fs}px;font-weight:bold">${esc(o.label)}</center></v:roundrect><![endif]-->` +
    `<!--[if !mso]><!--><a href="${esc(o.href)}" style="display:inline-block;width:${w}px;line-height:${h}px;color:${color};font-family:${font};font-size:${fs}px;font-weight:bold;text-align:center;text-decoration:none;border-radius:${r}px">${esc(o.label)}</a><!--<![endif]-->` +
    `</td></tr></table>`;
}
