# Feature parity (functional benchmark vs Froala/CKEditor/TinyMCE categories)
Based on the master prompt's feature lists and general knowledge of those products; the public Froala documentation has not been reviewed in this iteration.

| Category | Tessa now | Gap |
|---|---|---|
| Basic formatting, lists, headings, align, indent, colours, fonts | Yes | format painter, checklists, emoji, special chars |
| Tables | Strong core | property panels, presets, move rows |
| Paste from Word/Excel/Docs/Sheets | Yes (synthetic-tested) | real captures, PowerPoint/Outlook/Gmail normalisers |
| Source code view (syntax highlight, lint, format, search, live preview) | Yes | find/replace across WYSIWYG, spellcheck adapter |
| Images, files, links UI | Yes (upload, resize, align, alt, border, replace, attachments, link dialog, autolink) | captions, galleries, crop UI, video/audio |
| Mentions (@ # $ / custom) | Yes | notification/permission layer is host-side by design |
| Email: import, inline-CSS export, validator, EML, VML button, preheader, mobile/desktop preview | Yes (static analysis only) | real-client rendering tests, merge tags/templates library, ESP integrations |
| HTML fidelity mode (full documents, style blocks, conditional comments) | Yes | structural WYSIWYG editing of tables/layout |
| Import/export DOCX/PDF/Markdown | No (HTML/JSON/TSV only) | Phase 5 |
| Collaboration, comments, track changes | No | Phase 6 |
| Framework wrappers | React demo only | Phase 7 |

## Phases 5–8 (vs. Froala / CKEditor / TinyMCE class editors)
| Capability | Status here | Note |
|---|---|---|
| DOCX import/export | Implemented, round-trip tested | vendors often gate this behind paid/cloud services; ours is unverified in real Word |
| XLSX import/export of tables | Implemented | unusual among WYSIWYG editors |
| PDF export | Implemented (server, Chromium) | |
| Real-time collaboration | Implemented (Yjs) | no comments/suggestions/track changes yet |
| Framework wrappers | React, Vue, custom element | Angular not built |
| AI assistant | Implemented, consent-gated | untested against a real model |
| i18n / RTL | 4 locales, unreviewed | |
| Accessibility | axe-clean (WCAG 2.1 A/AA automated) | no AT testing |
| Track changes, comments, equation editor, spell-check service, plugin marketplace | Not started | |

## Added in the capability tranche (status: Tested unless noted)
Find & replace (case/whole word/regex/in selection/preserve case) · word limit · format painter · checklists · code blocks with highlighting · math · video/audio embeds · image gallery · emoji / special characters · source (HTML) view · comments · suggesting mode (single-paragraph text edits) · version history with compare/restore · per-role editing limits (client-side) · RTF / PDF-text import · Angular wrapper · mobile toolbar · dark theme · SVG icons. Not at parity: full track-changes (structural edits), real-time comments across processes without Yjs, spell-check beyond native, Word-fidelity equations, PDF layout import, legacy .doc/.xls import.
