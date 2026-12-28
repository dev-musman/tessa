# Formatting compatibility (current)
Legend: ✔ preserved as editable structure · ◐ preserved with normalisation · ✖ not preserved (reported)

| Property | Word | Excel | Docs | Sheets |
|---|---|---|---|---|
| bold/italic/underline/strike/sup/sub | ✔ | ✔ | ✔ | ✔ |
| font family/size, text colour, highlight | ✔ | ✔ | ✔ | ✔ |
| heading levels | ✔ | – | ✔ | – |
| alignment, indent, line-height, spacing | ✔ | ✔ | ✔ | ✔ |
| nested/multilevel lists, roman/alpha markers | ✔ (mso-list) | – | ◐ | – |
| tables: cell bg, per-side borders, merges, col widths (px), row heights | ✔ | ✔ | ✔ | ✔ |
| displayed number formats | – | ✔ (as shown text) | – | ✔ |
| formulas | – | metadata only | – | metadata only |
| local images | ✖ reported | – | – | – |
| mso-* with no CSS equivalent, vendor CSS | ✖ reported | ✖ | ✖ | ✖ |
| scripts, handlers, remote CSS `url()`, iframes, svg | ✖ removed, listed in diagnostics | | | |
Basis: synthetic fixtures; see KNOWN_LIMITATIONS.md.

## DOCX / XLSX (Phase 5)
Carried both ways (tested by round-trip): bold/italic/underline/strike/sub/sup, colour, highlight, font family/size, alignment, indent, line height/spacing, headings (neutral style, no invented colour), nested lists with start numbers, tables (merges, shading, per-side borders, widths, vertical align, header row), images, hyperlinks. XLSX: values, formulas, number formats, merges, fills, borders, widths.
Reported, not carried: mentions/attachments (flattened), custom bullet marker styles, charts, comments, footnotes, headers/footers, text boxes, theme colours in XLSX, conditional formatting, data validation. Never opened in real Word/Excel — see KNOWN_LIMITATIONS.
