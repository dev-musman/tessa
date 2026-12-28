# Tessa

A complete WYSIWYG rich text editor in one package: toolbar, tables, find & replace, comments, track changes, math, email HTML, and **Excel, Word, PDF and CSV files**. Works with plain JavaScript, React, Vue, Angular and Web Components. Built on ProseMirror and TypeScript.

```bash
npm install @dev-usma-07/tessa
```

There is nothing else to install and no CSS file to import.

## Quick start

```html
<div id="editor"></div>
```

```js
import { EditorUI, extras, review } from "@dev-usma-07/tessa";

const ui = new EditorUI("#editor", {
  content: "<p>Hello</p>",
  plugins: [...extras().plugins, ...review().plugins], // optional: find & replace, math, comments, …
});

ui.editor.on("change", ({ envelope }) => console.log(envelope.html));
ui.editor.getHTML();
```

Use a bundler (Vite, webpack, Next.js, Angular CLI, …). The editor needs a browser, so create it on the client only.

### React

```jsx
import { useState } from "react";
import { TessaView } from "@dev-usma-07/tessa/react";

export default function App() {
  const [html, setHtml] = useState("<p>Hello</p>");
  return <TessaView value={html} onChange={setHtml} />;
}
```

### Vue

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

`TessaView` is the same component. `v-model` is the HTML. Other props: `read-only`, `toolbar`, `status-bar`, `placeholder`, `min-height`, `max-height`, `toolbar-buttons` (for example `['bold','italic','insertLink']`), and `options` for upload, mentions and plugins. Events: `change`, `focus`, `blur`, `ready` (the editor instance) and `error`. The component exposes `editor`. Styles are injected automatically; there is no separate CSS import.

To try the editor before installing it in an app, run the repository playground and open `/preview.html`.

Uploads need a host adapter (`options.media`). Without one, images can still be inserted from a safe URL. The editor sanitises pasted and loaded HTML, but the application must sanitise HTML again before it is stored or shown to other people.

### Angular

`IpsEditorComponent` from `@dev-usma-07/tessa/angular` is a standalone component that works with `ngModel` and reactive forms. It is compiled at run time, so add `import "@angular/compiler";` as the first line of `main.ts`.

### Web Component

```js
import { defineIpsEditor } from "@dev-usma-07/tessa";
defineIpsEditor(); // <ips-editor value="<p>Hello</p>"></ips-editor>
```

## Excel

The toolbar has an **Import** button and an **Export** menu. The same is available from code:

```js
await ui.importFile(file);        // .xlsx .xlsm .xls .csv .tsv .docx .doc .rtf .pdf .md .html .txt
await ui.exportFile("xlsx");      // downloads; also "docx", "csv", "markdown", "html"

const { data, report } = await ui.editor.exportAs("xlsx"); // bytes, to upload or store
console.log(report.issues);                                // anything that could not be carried over
```

| | Import | Export |
| --- | --- | --- |
| `.xlsx` / `.xlsm` | yes | `.xlsx` |
| `.csv` / `.tsv` | yes | `.csv` |
| `.xls` (Excel 97–2003) | yes | no, save as `.xlsx` |

Carried both ways: numbers, dates and number formats, formulas, merged cells, fonts, colours, borders, alignment, column widths, row heights, links, pictures and multiple sheets (each sheet is a heading followed by a table).

Good to know:

- Excel export contains the document's **tables**. Text outside tables is not included; use Word export for that.
- Formulas are kept but **not calculated in the editor**. Excel recalculates them when it opens the file. If you add, move or delete rows or columns in the editor, formula references are not adjusted.
- Charts, comments, conditional formatting, filters, data validation and macros are not imported.
- Importing PDF in the browser needs the pdf.js worker: `configurePdfImport({ workerSrc })`.

Hide the buttons with `fileMenu: false`; set the download name with `exportName: "report"`.

## Common options

| Option | Purpose |
| --- | --- |
| `content`, `readOnly`, `placeholder` | Initial HTML and state |
| `theme` | `"light"`, `"dark"` or `"auto"` |
| `locale` | `"en"`, `"es"`, `"fr"`, `"de"`, `"ar"` (right-to-left) or your own catalogue |
| `toolbar`, `statusBar`, `fileMenu` | Show or hide parts of the interface |
| `media` | Upload adapter; turns on image and file buttons |
| `mentions` | `@mention` sources |
| `plugins` | Extra features, e.g. `extras().plugins` |

## Node server (optional)

`@dev-usma-07/tessa/server` has document storage, uploads, collaboration rooms and PDF export. PDF export also needs `npm install playwright-core` and a Chromium browser.

## License

Apache-2.0. See `LICENSE` and `NOTICE`.
