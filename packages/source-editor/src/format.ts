import beautify from "js-beautify";
/** Pretty-print HTML. Whitespace between inline elements can change; the user triggers this explicitly and it is undoable in the editor. */
export function formatHtml(html: string, opts: { indent?: number; wrap?: number } = {}): string {
  return beautify.html(html, { indent_size: opts.indent ?? 2, wrap_line_length: opts.wrap ?? 120, inline: ["a", "b", "i", "u", "em", "strong", "span", "font", "s", "sub", "sup", "code", "img", "br"], unformatted: ["pre", "textarea", "style", "script"], content_unformatted: ["pre", "textarea"], indent_inner_html: true, preserve_newlines: true, max_preserve_newlines: 2, extra_liners: [] });
}
