# Tessa SDK

A framework-independent WYSIWYG editor SDK built on ProseMirror and TypeScript. It focuses on **keeping formatting** when content moves in and out: paste from Word, Excel, Google Docs and Sheets, import DOCX / XLSX / legacy `.doc` / `.xls` / RTF / PDF / Markdown, and export to portable HTML, DOCX, XLSX, Markdown and PDF.

> Status: pre-1.0 (`0.1.0`). See [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md) for what is verified and [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md) for what is not. Output is not pixel-identical to Word/Excel/Outlook, and nothing here claims it is.

## Features

- **Clipboard pipeline** with source detection (Word, Excel, Google Docs/Sheets, LibreOffice, web) and a fidelity report for every paste (preserved / normalized / unsupported / removed for security).
- **Tables**: merge/split, borders, shading, column resize, contextual toolbar.
- **Find & Replace**: match case, whole word, regular expressions (guarded), in-selection, preserve case, `$1` capture groups; replacements keep the surrounding formatting.
- **Import**: DOCX, XLSX, RTF, Markdown, PDF (text, links, columns, tables, lists; plus an original-page viewer), legacy `.doc` and `.xls`. Unsupported content is reported, never silently dropped.
- **Review**: comments, suggesting / track changes, revision history, role-based permissions.
- **Extras**: mentions, media upload adapters, links, math, code highlighting, embeds, gallery, tasks, format painter, word limit, email-safe HTML.
- **Collaboration** (local/room protocol), **i18n** (en, es, fr, de, ar with RTL), light/dark theme.
- **Wrappers**: React, Vue, Angular, Web Component. Optional Node server (SQL/S3 storage, AI providers).
- **Security**: sanitized HTML and CSS allowlist, no execution of imported markup, no remote asset fetching, size/nesting/time limits. See [SECURITY.md](SECURITY.md).

## Install

One package with everything (browser-safe features: editor, UI, clipboard, tables, find & replace, review, import/export, email, i18n, …):

```bash
npm i @dev-usma-07/tessa
```

```ts
import { EditorUI, findReplace, importFile } from "@dev-usma-07/tessa";
```

Everything is inside that one package, including the wrappers: `@dev-usma-07/tessa/react`, `/vue`, `/angular` and `/server` (Node). React, Vue and Angular themselves are not installed for you. See [packages/tessa/README.md](packages/tessa/README.md) for usage, including Excel. If two modules export the same name, one is prefixed (`TableCommand`, `EmailConversionReport`, `HtmlFidelityReport`).

Supported HTML from `getHTML()`: `p`, `h1`–`h6`, `strong`/`b`, `em`/`i`, `u`, `s`, `sub`, `sup`, `span` with colour, font, size and highlight, `a` with a safe `href`, `ul`, `ol`, `li`, `blockquote`, `pre`, `hr`, `br`, `img`, and `table`/`tr`/`td`/`th` (including merged cells). Scripts, event handlers and `javascript:` URLs are removed. Client sanitising is not a substitute for sanitising on the server.

## Quick start

```ts
import { EditorUI, findReplace } from "@dev-usma-07/tessa";

const ui = new EditorUI(document.getElementById("editor")!, {
  theme: "auto",
  plugins: [findReplace()],
  placeholder: "Paste from Word, Excel or Google Docs…",
});

ui.editor.on("change", ({ envelope }) => save(envelope.html));
const html = ui.editor.getHTML();      // portable HTML with inline styles
const json = ui.editor.getJSON();      // versioned document envelope
```

Importing a file:

```ts
import { importFile, exportDocx, configurePdfImport } from "@dev-usma-07/tessa";

const result = await importFile(file);          // detects docx/xlsx/doc/xls/rtf/pdf/md
ui.editor.setHTML(result.html);
console.log(result.report.issues);              // what could not be reproduced

// PDF in the browser needs the pdf.js worker:
configurePdfImport({ workerSrc: pdfWorkerUrl });
```

Legacy `.doc` / `.xls` are **import-only**: edit them here, then export to DOCX, XLSX, HTML or Markdown. Writing binary `.doc`/`.xls` is not supported.

## Packages

| Package | Purpose |
| --- | --- |
| `@dev-usma-07/tessa` | Everything above in one import (sub-paths for React/Vue/Angular/server) |
| `@dev-usma-07/core` | Editor class, plugin and command registry |
| `@dev-usma-07/ui` | Toolbar, status bar, paste options, find panel, review UI |
| `@dev-usma-07/extras` | Find & replace, comments, track changes, math, code, embeds, … |
| `@dev-usma-07/import-export` | DOCX/XLSX/DOC/XLS/RTF/PDF/Markdown import, DOCX/XLSX/Markdown/PDF export |
| `@dev-usma-07/clipboard`, `@dev-usma-07/sanitization`, `@dev-usma-07/schema`, `@dev-usma-07/serialization`, `@dev-usma-07/tables`, `@dev-usma-07/formatting` | Building blocks |
| `@dev-usma-07/react`, `@dev-usma-07/vue`, `@dev-usma-07/angular`, `@dev-usma-07/element` | Framework wrappers |
| `@dev-usma-07/server`, `@dev-usma-07/ai`, `@dev-usma-07/collab`, `@dev-usma-07/email`, `@dev-usma-07/i18n`, … | Optional services and features |

## Develop

Requires Node ≥ 22 and pnpm. The editor is a frontend library; the playground does not need a backend.

```bash
pnpm install
pnpm dev
```

The development server serves the SDK playground at `http://localhost:5173/` and the manual preview page at `http://localhost:5173/preview.html`. If port 5173 is already in use, Vite prints the port it chose instead. Use the preview page to load a sample support reply, clear the editor, copy the generated HTML, and check paste.

Production build of the playground:

```bash
pnpm build
pnpm preview
```

`pnpm preview` serves the built files from `apps/playground/dist` at `http://localhost:4173/`. Direct navigation to `/preview.html` works because that file is part of the build. This preview server is only for checking the production build. It is not the development server.

```bash
pnpm typecheck && pnpm lint && pnpm test
pnpm test:e2e                       # Playwright: Chromium, Firefox, WebKit
pnpm build:packages                 # publish-ready bundles in dist/packages/
pnpm smoke:packages                 # install the packed tarballs and load them
```

The Vue package is imported as `@dev-usma-07/tessa/vue`. Styles are injected by the editor; the host app does not import a separate CSS file. Do not publish a new version until that release is approved.

## Publishing to npm

See [docs/PACKAGING.md](docs/PACKAGING.md). Short version: `npm login`, then `pnpm build:packages`, then `node scripts/publish-packages.mjs --publish`. You need to have publish rights in the `dev-usma-07` npm organization (the packages publish under the `@dev-usma-07` scope).

## Third-party test data

`fixtures/legacy/` contains sample files from Apache POI under Apache-2.0 (see `fixtures/legacy/NOTICE`).

## License

Copyright 2026 IPS. Licensed under the [Apache License 2.0](LICENSE); see [NOTICE](NOTICE) for third-party attributions.
