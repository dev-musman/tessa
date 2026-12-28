import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { EditorUI } from "@dev-usma-07/ui";
import { extras, review } from "@dev-usma-07/extras";
import { createDataUrlAdapter } from "@dev-usma-07/media";
import { configurePdfImport } from "@dev-usma-07/import-export";
import pdfWorker from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import excel from "../../../fixtures/excel/statement-follow-up-report.html?raw";
import excelText from "../../../fixtures/excel/statement-follow-up-report.txt?raw";
import word from "../../../fixtures/word/report.html?raw";
import docs from "../../../fixtures/google-docs/doc.html?raw";
import "./app.css";
import "./preview.css";

configurePdfImport({ workerSrc: pdfWorker, standardFontDataUrl: "/pdf-fonts/", cMapUrl: "/pdf-cmaps/" });

const SAMPLE = `<h2>Statement follow-up</h2>
<p>Hello,</p>
<p>Thanks for contacting support. I checked the account and the latest statement is ready.</p>
<ul><li>Confirm the phone number on file</li><li>Resend the statement if the address is correct</li></ul>
<ol><li>Open the account</li><li>Choose <strong>Statements</strong></li></ol>
<p>Details are in <a href="https://example.com/help/statements">the statement guide</a>.</p>
<blockquote><p>Reply with the account number if the balance looks wrong.</p></blockquote>
<table><tbody>
<tr><td colspan="3"><p><strong>Open balance</strong></p></td></tr>
<tr><td><p>Description</p></td><td><p>Count</p></td><td><p>Balance</p></td></tr>
<tr><td><p>Wrong number</p></td><td><p>16</p></td><td><p>$3,105.41</p></td></tr>
<tr><td><p>No answer</p></td><td><p>135</p></td><td><p>$30,815.52</p></td></tr>
</tbody></table>
<p>Regards,<br>Support team</p>`;

const START = `<p>Hello, thanks for writing in. I am checking the statement request and will reply with the next step.</p>`;

const PEOPLE = [
  { id: "ag_1", type: "agent", label: "Amina Shah", department: "Support" },
  { id: "ag_2", type: "agent", label: "Omar Malik", department: "Billing" },
  { id: "ag_3", type: "agent", label: "Sara Khan", department: "Support" },
];

const FEATURES: { id: string; name: string; how: string }[] = [
  { id: "format", name: "Bold, italic, underline, lists, links, tables", how: "Use the toolbar, or load the sample reply." },
  { id: "paste", name: "Copy and paste", how: "Paste from Excel, Word, or the buttons below. Tables, lists, and links should stay." },
  { id: "mention", name: "Mentions", how: "Type @ and choose Amina, Omar, or Sara." },
  { id: "image", name: "Images and files", how: "Upload an image, insert one from a URL, or attach a PDF, text, or CSV file and click it to download." },
  { id: "find", name: "Find and replace", how: "Press Ctrl+F." },
  { id: "review", name: "Comments, suggestions, and history", how: "Open Review. Select text to comment, turn on suggesting mode, or save a version." },
  { id: "files", name: "Import and export", how: "Use Import, or Export for Excel, Word, CSV, Markdown, or HTML." },
  { id: "extras", name: "Checklist, formula, emoji, embeds, and code", how: "Use the extra toolbar controls after the export menu." },
  { id: "source", name: "HTML source and fullscreen", how: "Use the last two toolbar buttons." },
];

const localFiles = new Map<string, { href: string; name: string }>();
const imageUpload = createDataUrlAdapter();
async function previewUpload(file: File, ctx: { kind: string; onProgress: (fraction: number) => void; signal: AbortSignal }) {
  if (ctx.kind === "image") return imageUpload(file, ctx as Parameters<typeof imageUpload>[1]);
  if (ctx.signal.aborted) throw new Error("Upload cancelled");
  ctx.onProgress(0.4);
  const id = "file_" + Math.random().toString(36).slice(2, 10);
  localFiles.set(id, { href: URL.createObjectURL(file), name: file.name });
  ctx.onProgress(1);
  return { assetId: id, url: "/preview-local/" + id, name: file.name, size: file.size, mime: file.type || "application/octet-stream" };
}

function pasteInto(html: string, text: string) {
  const dt = new DataTransfer();
  if (html) dt.setData("text/html", html);
  dt.setData("text/plain", text);
  const el = document.querySelector<HTMLElement>(".ProseMirror");
  el?.focus();
  el?.dispatchEvent(Object.defineProperty(new ClipboardEvent("paste", { bubbles: true, cancelable: true }), "clipboardData", { value: dt }));
}

function Preview() {
  const host = useRef<HTMLDivElement>(null);
  const ui = useRef<EditorUI | null>(null);
  const [html, setHtml] = useState(START);
  const [draft, setDraft] = useState(START);
  const [copied, setCopied] = useState("");
  const [showHtml, setShowHtml] = useState(true);
  const [mentions, setMentions] = useState("No mentions yet");

  useEffect(() => {
    const editor = new EditorUI(host.current!, {
      content: START,
      placeholder: "Write the ticket reply… Type @ to mention an agent.",
      minHeight: 220,
      maxHeight: 420,
      statusBar: true,
      author: "Preview agent",
      paste: { defaultMode: "keep-source" },
      links: { defaultTarget: "_blank" },
      plugins: [...extras().plugins, ...review({ author: "Preview agent" }).plugins],
      media: { compress: false, upload: previewUpload, allowedFileTypes: ["application/pdf", "text/plain", "text/csv"] },
      mentions: { triggers: [{ character: "@", entityType: "agent", search: async (q) => PEOPLE.filter((p) => p.label.toLowerCase().includes(q.toLowerCase())) }] },
    });
    ui.current = editor;
    (window as unknown as { __editor?: unknown }).__editor = editor.editor;
    const sync = () => {
      const next = editor.editor.getHTML();
      setHtml(next);
      setDraft(next);
      const found = editor.editor.getMentions();
      setMentions(found.length ? found.map((m) => m.label).join(", ") : "No mentions yet");
    };
    const off = editor.editor.on("change", sync);
    const downloadLocal = (e: MouseEvent) => {
      const link = (e.target as HTMLElement | null)?.closest?.("a");
      if (!link) return;
      const id = new URL(link.href, location.href).pathname.match(/^\/preview-local\/([^/]+)$/)?.[1];
      const file = id ? localFiles.get(id) : undefined;
      if (!file) return;
      e.preventDefault();
      const dl = document.createElement("a");
      dl.href = file.href; dl.download = file.name; dl.click();
    };
    document.addEventListener("click", downloadLocal);
    sync();
    return () => { off(); document.removeEventListener("click", downloadLocal); editor.destroy(); ui.current = null; for (const file of localFiles.values()) URL.revokeObjectURL(file.href); localFiles.clear(); };
  }, []);

  const loadSample = () => { ui.current?.editor.setHTML(SAMPLE); };
  const clear = () => { ui.current?.editor.setHTML("<p></p>"); ui.current?.editor.focus(); };
  const copyHtml = async () => {
    try { await navigator.clipboard.writeText(html); setCopied("HTML copied"); return; }
    catch { /* Clipboard permission is not always available after the permission prompt. */ }
    const pre = document.querySelector("[data-testid=preview-html]");
    if (pre) {
      const range = document.createRange(); range.selectNodeContents(pre);
      const sel = window.getSelection(); sel?.removeAllRanges(); sel?.addRange(range);
    }
    setCopied("Clipboard access was blocked. The HTML is selected; press Ctrl+C to copy it.");
  };
  const applyDraft = () => { ui.current?.editor.setHTML(draft); };
  const synced = draft === html;

  return (
    <>
    <header className="site-header">
      <div className="brand"><strong>Tessa</strong><span>Preview</span></div>
      <nav className="site-nav" aria-label="Pages">
        <a href="/">Editor</a>
        <a href="/preview.html" aria-current="page">Preview</a>
        <a href="/email.html">Email &amp; HTML</a>
        <a href="/collab.html">Collaboration</a>
      </nav>
    </header>
    <div className="pv">
      <header>
        <h1>Tessa editor preview</h1>
        <p className="lead">The real Tessa editor, with the SDK features that the toolbar shows. Paste a reply, mention an agent, and inspect the HTML that would be saved.</p>
      </header>
      <div ref={host} data-testid="preview-editor" />
      <div className="pv-actions">
        <button type="button" onClick={loadSample}>Load sample reply</button>
        <button type="button" onClick={clear}>Clear editor</button>
        <button type="button" onClick={() => setShowHtml((v) => !v)}>{showHtml ? "Hide HTML" : "Show HTML"}</button>
        <button type="button" onClick={() => void copyHtml()}>Copy HTML</button>
        {copied && <span>{copied}</span>}
      </div>
      <div className="pv-grid">
        {showHtml && <section className="pv-card"><h2>Generated HTML</h2><pre data-testid="preview-html">{html}</pre></section>}
        <section className="pv-card"><h2>Rendered preview</h2><div className="pv-preview" data-testid="preview-render" dangerouslySetInnerHTML={{ __html: html }} /></section>
      </div>
      <section className="pv-card" style={{ marginTop: 14 }}>
        <h2>Content synchronization</h2>
        <p>The HTML below follows the editor. Edit it and apply it to send the change back.</p>
        <textarea aria-label="Synchronized HTML" value={draft} onChange={(e) => setDraft(e.target.value)} />
        <div className="pv-sync">
          <button type="button" onClick={applyDraft}>Apply HTML to editor</button>
          <span className={synced ? "ok" : "bad"}>{synced ? "Editor and HTML are in sync" : "HTML differs from the editor until you apply it"}</span>
        </div>
      </section>
      <section className="pv-card pv-paste">
        <h2>Copy and paste check</h2>
        <p>Copy a table from Excel, a formatted paragraph from Word, or this sample text, then paste it into the editor. The buttons paste the same clipboard HTML those apps produce.</p>
        <div className="pv-actions">
          <button type="button" onClick={() => pasteInto(excel, excelText)}>Paste Excel report</button>
          <button type="button" onClick={() => pasteInto(word, "Quarterly Report")}>Paste Word report</button>
          <button type="button" onClick={() => pasteInto(docs, "Google Docs")}>Paste Google Docs</button>
          <button type="button" onClick={() => pasteInto("", "Please resend the statement and confirm the balance of $3,105.41.")}>Paste plain text</button>
        </div>
        <p><strong>Sample text:</strong> Please resend the statement and confirm the balance of $3,105.41.</p>
      </section>
      <section className="pv-card pv-paste">
        <h2>Mentions</h2>
        <p>Type @ in the editor and choose an agent. Current mentions: <span data-testid="preview-mentions">{mentions}</span></p>
      </section>
      <section className="pv-card pv-paste">
        <h2>SDK features on this page</h2>
        <ul className="pv-features">
          {FEATURES.map((f) => <li key={f.id}><strong>{f.name}.</strong> {f.how}</li>)}
        </ul>
      </section>
    </div>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<Preview />);
