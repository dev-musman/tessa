# Changelog
## @dev-usma-07/tessa 0.2.3
- Paste keeps `+N more` / collapse controls and the hidden values they reveal.
- Wide tables scroll horizontally instead of crushing columns. Fullscreen covers the window after paste.
- Table properties stays readable on hover. Fullscreen keeps mentions, find, review, dialogs, table tools, emoji, and HTML source usable. Escape closes those overlays before leaving fullscreen.

## @dev-usma-07/tessa 0.2.2
- Angular: `IpsEditorComponent` is a standalone Ivy component. A clean Angular 19 consumer can run `ng build --configuration production` and use ngModel or reactive forms.
- Paste options: the menu has a title, close button, and selected-option styling. Choosing an option hides the menu.

## @dev-usma-07/tessa 0.2.1
- Toolbar groups follow a compact editing order: history, style, text, paragraph, insert, and view. The editing area, focus ring, popups, and status bar show the current block and formatting.
- Preview page at `/preview.html` for sample replies, HTML output, rendered preview, paste checks, mentions, and the toolbar features enabled on that page. Local file attachments on the preview download from the browser. Find and review panels open below the toolbar.
- Toolbar dropdowns keep the text selection. Letter spacing Normal and code language Plain apply, choosing a code language turns the current paragraph into a code block, and Change case uses the current word when nothing is selected.
- Playground, email, collaboration, and preview pages share one header and a cleaner layout, with collaboration editors stacking on a narrow screen.
- Empty editor shows its placeholder. The placeholder text is read from the editor itself.
- Excel copy/paste keeps the formatted table. Excel puts the clipboard fragment inside `<table>`, and that wrapper is restored so merged headers, colours, borders and values stay editable.
- Compact toolbar: grouped history, text, paragraph, insert and view controls; line spacing, fullscreen, colour palettes, and HTML source on the main bar.
- Line spacing, fullscreen, and image insert from a URL work without an upload adapter. Image alt, size, alignment and delete work the same way.
- Vue: `TessaEditor` export, `minHeight`, `maxHeight`, `toolbarButtons`, and `focus` / `blur` events. `TessaView` is unchanged for existing apps.

## @dev-usma-07/tessa 0.2.0
- **One self-contained package.** React, Vue, Angular and server entry points work without installing other `@dev-usma-07/*` packages.
- **Toolbar Import button and Export menu** (Excel, Word, CSV, Markdown, HTML); `EditorUI.importFile` / `exportFile`; options `fileMenu`, `exportName`.
- **Excel, fixed:** editing an imported number exported the old value; typed numbers and dates were exported as text; shared formulas were imported empty; formula results lost their number format; bold/colour was lost on numeric cells; hidden rows stretched merged cells and left formulas pointing at the wrong cells.
- **Excel, added:** links, pictures, rich text, theme colours, displayed date/number formats, recalculation on open, `.xlsm`. **CSV/TSV** import and export.
- Importing with the cursor in a table adds the content after the table instead of nesting it.

## 0.1.0 (unreleased) — Phase 1+2 slice
Monorepo (pnpm), packages: schema, sanitization, serialization, clipboard, formatting, tables, core, ui, test-utils; React/Vite playground; Vitest + Playwright suites; synthetic fixtures; tracking docs.

## Phase 3 (unreleased)
Added mentions, links (dialog, autolink, validation), media (upload manager, adapters, image editing, attachments), new schema nodes (mention, attachment) and image attributes, core options/events/API, UI (mention list, link dialog, image bar, upload strip), playground demos, 43 unit and 6 E2E tests. Fixed: `rgb()` background values were truncated when pasted from Chrome-sourced HTML; ProseMirror base CSS now shipped.

## Phase 4 (unreleased)
Added `@dev-usma-07/html-fidelity` (sanitised document model, sandboxed iframe editor, DOM patch, DOM undo/redo, commands), `@dev-usma-07/email` (inline-CSS export, compatibility validator, EML import, bulletproof button, preheader, send guard, conversion report), `@dev-usma-07/source-editor` (CodeMirror 6, parse5 + policy diagnostics, format, live preview), `Tessa.getEmailHTML`, playground `email.html`, fixtures/email, 54 unit and 5 E2E tests. Changed: CSS `!important` is now preserved by the HTML/email policy (it was previously dropped); shared inliner moved to `@dev-usma-07/sanitization`. Fixed during development: `<style>`/`<meta>` were being pushed from `<head>` into `<body>`; cross-realm `ArrayBuffer` failure in EML parsing under jsdom.

## Phases 5–8 (unreleased)
Added `@dev-usma-07/import-export` (DOCX/XLSX/Markdown/PDF), `@dev-usma-07/collab` + `@dev-usma-07/collaboration` (Yjs), `@dev-usma-07/server` (documents, uploads, PDF, email test, AI proxy, collab rooms), `@dev-usma-07/element`, `@dev-usma-07/react`, `@dev-usma-07/vue`, `@dev-usma-07/i18n` (es/fr/de/ar), `@dev-usma-07/ai`. Core: `exportAs`, `importFile`, pluggable history (`disableBuiltinHistory`). UI: localisation, WAI-ARIA toolbar keyboard model, editor role/name, CSS-drawn glyph labels. Playground: file import/export with conversion report, language switch, collaboration page.
Fixed: sanitiser reported `<body>` and empty `style` as removals; stack overflow on deeply nested HTML; memory exhaustion on huge colspan/rowspan; DOCX export painted headings blue; import merged into the previous undo step.

## UI refresh (unreleased)
Modern theme for `@dev-usma-07/ui` (CSS custom properties, `theme: "light" | "dark" | "auto"`), custom table grid picker (8×8 + custom size, header toggle, keyboard), floating "Table properties" panel (rows/columns, cell colour swatches + hex, per-side borders, alignment, padding, width, striped rows, delete; live, undoable, validated), roving-tabindex toolbar kept. Playground restyled. Table UI strings translated (es/fr/de/ar, unreviewed).

## Capability tranche (unreleased)
Added `@dev-usma-07/extras` (find & replace, word limit, format painter, checklists, code highlighting, math, video/audio, gallery, comments, suggesting mode, version history, role permissions), `@dev-usma-07/angular`, RTF and PDF-text import, SQLite and S3-compatible storage adapters, Anthropic/OpenAI-compatible AI backends for the server proxy, `RoomBus` for multi-process rooms, Yjs comment store, deterministic collab seeding, table move/width/presets, Review panel, source view, emoji/special-character pickers, SVG toolbar icons, mobile toolbar, playground configuration sidebar, lazy loading of docx/exceljs/pdf.js, package build + smoke scripts, CI workflow. Cross-browser E2E (Firefox, WebKit) added.
Fixed: suggestion `<del>` was parsed as plain strikethrough; consecutive typing created one suggestion per key; Safari did not close the find panel with Escape; the page scrolled sideways on narrow screens; exports silently ignored checklists/math/media (now carried or reported).

## Unreleased — find/replace, legacy Office and PDF
- Find & replace: regular expressions (guarded), capture-group replacement, in-selection scope, preserve case, line breaks in replacement; replacement keeps formatting; fixes "replacement containing the query loops".
- Import legacy Word (.doc) and Excel (.xls) binary files; detection by content.
- PDF import now rebuilds bold/italic, links, lists, tables, columns, alignment and reports images; new PDF page viewer (`openPdfView`) and playground "Original PDF" panel.
- Fixture set from Apache POI test data (`fixtures/legacy`, Apache-2.0).
