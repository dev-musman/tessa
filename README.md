# Tessa

Tessa is a rich-text editor SDK for product teams that need formatted content to survive copy, paste, import, and export. It is built on ProseMirror and TypeScript, and it ships as one installable package: `@dev-usma-07/tessa`.

[![npm](https://img.shields.io/npm/v/@dev-usma-07/tessa.svg)](https://www.npmjs.com/package/@dev-usma-07/tessa)
[![license](https://img.shields.io/npm/l/@dev-usma-07/tessa.svg)](LICENSE)

**Current release:** `@dev-usma-07/tessa@0.2.1` on npm, matching `packages/tessa/package.json`.

See [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md) for verification notes and [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md) for limits. Output is not pixel-identical to Word, Excel, or Outlook.

## Features

- Toolbar editing: undo/redo, headings, fonts, sizes, bold, italic, underline, strike, super/subscript, colour, highlight, lists, alignment, indent, line spacing, quote, links, images, tables, attachments, and mentions.
- Clipboard pipeline with source detection for Word, Excel, Google Docs/Sheets, LibreOffice, and the web. Each paste produces a fidelity report.
- Tables: insert, merge/split, borders, shading, resize, and a contextual table bar.
- Find and replace, including match case, whole word, and guarded regular expressions.
- Import DOCX, XLSX, XLSM, CSV, TSV, legacy `.doc` / `.xls`, RTF, Markdown, HTML, text, and PDF. Export HTML, DOCX, XLSX, CSV, and Markdown.
- Optional review tools: comments, suggesting mode, revision history, and role-based permissions.
- Optional extras: mentions, media adapters, math, code highlighting, embeds, gallery, tasks, format painter, and word limit.
- Themes, locales (`en`, `es`, `fr`, `de`, `ar` with RTL), and email-safe HTML helpers.
- Framework entry points for React, Vue, and Angular, plus a Web Component.
- Optional Node server entry for document storage, uploads, collaboration rooms, and PDF export.

Svelte, Django, and WordPress adapters are not implemented. The Web Component can be used from plain HTML, but those platforms have not been tested here.

## Requirements

- A bundler such as Vite, webpack, Next.js, or Angular CLI. The editor runs in the browser; create it on the client only.
- Node.js 22 or later for development, package builds, and the optional server entry. SQLite storage needs Node 22.5 or later.
- React 18+, Vue 3.3+, or Angular 17+ only when you use that framework entry.
- Modern Chromium, Firefox, and WebKit browsers. The automated browser suite runs those three engines.

## Install

```bash
npm install @dev-usma-07/tessa
```

That one package is enough for the editor, toolbar, clipboard, tables, import/export, React, Vue, Angular, and the Web Component. Do not install the internal `@dev-usma-07/*` workspace packages for a normal app. There is no separate CSS file to import; the editor injects its styles.

| Import | Use |
| --- | --- |
| `@dev-usma-07/tessa` | Editor UI, plugins, import/export, Web Component |
| `@dev-usma-07/tessa/react` | `TessaView` |
| `@dev-usma-07/tessa/vue` | `TessaView` and `TessaEditor` |
| `@dev-usma-07/tessa/angular` | `IpsEditorComponent` |
| `@dev-usma-07/tessa/server` | Optional Node APIs |

React, Vue, and Angular themselves are peer dependencies. Install the framework your app already uses.

## JavaScript / TypeScript

```html
<div id="editor"></div>
```

```ts
import { EditorUI, extras, review } from "@dev-usma-07/tessa";

const ui = new EditorUI("#editor", {
  content: "<p>Hello</p>",
  placeholder: "Write here…",
  plugins: [...extras().plugins, ...review().plugins],
});

ui.editor.on("change", ({ envelope }) => {
  console.log(envelope.html);
});

ui.editor.getHTML();
ui.editor.getJSON();
```

`EditorUI` accepts a CSS selector or an element. `extras()` and `review()` are optional.

## React

```jsx
import { useState } from "react";
import { TessaView } from "@dev-usma-07/tessa/react";

export default function App() {
  const [html, setHtml] = useState("<p>Hello</p>");
  return <TessaView value={html} onChange={setHtml} />;
}
```

`value` is controlled HTML. `onChange(html, envelope)` fires after edits. A ref exposes `{ editor }`. `useTessaRef()` is also exported.

## Vue

```vue
<script setup>
import { ref } from "vue";
import { TessaEditor } from "@dev-usma-07/tessa/vue";

const html = ref("<p>Hello</p>");
</script>

<template>
  <TessaEditor
    v-model="html"
    placeholder="Write your message..."
    :min-height="160"
    :max-height="480"
  />
</template>
```

`TessaEditor` and `TessaView` are the same component. `v-model` is the HTML string. Other props: `read-only`, `toolbar`, `status-bar`, `placeholder`, `min-height`, `max-height`, `toolbar-buttons`, and `options`. Events: `change`, `focus`, `blur`, `ready`, and `error`.

## Angular

`IpsEditorComponent` is a standalone component. It works with `ngModel` and reactive forms. A clean Angular 19 consumer production build is part of `pnpm smoke:angular`.

```ts
import { Component } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { IpsEditorComponent } from "@dev-usma-07/tessa/angular";

@Component({
  standalone: true,
  imports: [FormsModule, IpsEditorComponent],
  template: `<ips-editor [(ngModel)]="html"></ips-editor>`,
})
export class EditorHost {
  html = "<p>Hello</p>";
}
```

## Web Component

```js
import { defineIpsEditor } from "@dev-usma-07/tessa";

defineIpsEditor();
```

```html
<ips-editor value="<p>Hello</p>"></ips-editor>
```

## Toolbar, clipboard, and files

The default toolbar includes history, style, text, paragraph, insert, import/export, extras, fullscreen, and HTML source. Hide the file buttons with `fileMenu: false`. Limit the visible controls with `toolbarButtons`.

Paste from Word or Excel keeps supported formatting. Excel clipboard HTML that places the fragment inside a table is restored as an editable table. Unsafe markup is removed; sanitise stored HTML again on the server.

```ts
await ui.importFile(file);     // .xlsx .xlsm .xls .csv .tsv .docx .doc .rtf .pdf .md .html .txt
await ui.exportFile("xlsx");   // also "docx", "csv", "markdown", "html"

const { data, report } = await ui.editor.exportAs("xlsx");
console.log(report.issues);
```

Legacy `.doc` and `.xls` import only. Export those documents as DOCX or XLSX. PDF import in the browser needs the pdf.js worker:

```ts
import { configurePdfImport } from "@dev-usma-07/tessa";
configurePdfImport({ workerSrc: pdfWorkerUrl });
```

Supported HTML from `getHTML()` includes `p`, `h1`–`h6`, `strong`/`b`, `em`/`i`, `u`, `s`, `sub`, `sup`, `span` with colour/font/size/highlight, `a` with a safe `href`, lists, `blockquote`, `pre`, `hr`, `br`, `img`, and tables, including merged cells. Scripts, event handlers, and `javascript:` URLs are removed.

## Package structure

The repository is a pnpm workspace. Application code should depend on `@dev-usma-07/tessa`.

| Path | Role |
| --- | --- |
| `packages/tessa` | Published all-in-one package |
| `packages/core`, `packages/ui`, `packages/clipboard`, … | Internal modules compiled into the main package |
| `packages/react`, `packages/vue`, `packages/angular`, `packages/element` | Framework and Web Component adapters |
| `packages/server` | Optional Node server |
| `apps/playground` | Local demo |

Older split packages such as `@dev-usma-07/core@0.1.1` exist on npm. They are not the recommended install path, and `@dev-usma-07/vue` is not published. Use the subpath exports of `@dev-usma-07/tessa` instead.

## Develop

```bash
pnpm install
pnpm dev
```

The playground is served at `http://localhost:5173/`. If that port is busy, Vite prints the port it chose. Other pages: `/preview.html`, `/email.html`, and `/collab.html`.

```bash
pnpm build
pnpm preview                 # production playground at http://localhost:4173/
pnpm typecheck
pnpm lint
pnpm test
pnpm test:e2e                # Playwright: Chromium, Firefox, WebKit
pnpm build:packages          # publish-ready bundles in dist/packages/
pnpm smoke:packages          # install the packed tarball and exercise it
```

`pnpm publish:packages` is a dry run. See [docs/PACKAGING.md](docs/PACKAGING.md) and [CONTRIBUTING.md](CONTRIBUTING.md).

## Documentation

- [packages/tessa/README.md](packages/tessa/README.md) — package usage, including Excel
- [docs/PACKAGING.md](docs/PACKAGING.md) — build, smoke test, and release
- [ARCHITECTURE.md](ARCHITECTURE.md)
- [SECURITY.md](SECURITY.md)
- [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md)
- [CHANGELOG.md](CHANGELOG.md)

## Contributing

Open an issue or pull request on [github.com/dev-musman/tessa](https://github.com/dev-musman/tessa). Keep package names as `@dev-usma-07/*`. Do not publish a release from a pull request.

## License

Copyright 2026 IPS. Licensed under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for third-party attributions. Sample files in `fixtures/legacy/` come from Apache POI under Apache-2.0.
