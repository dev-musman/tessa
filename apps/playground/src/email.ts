import { HtmlEditor } from "@dev-usma-07/html-fidelity";
import { SourceEditor, formatHtml, diagnose } from "@dev-usma-07/source-editor";
import { toEmailHtml, importEml, conversionReport, sendTestEmail, type MailboxAdapter } from "@dev-usma-07/email";
import TEMPLATE from "../../../fixtures/email/complex-template.html?raw";
import "./app.css";

const app = document.getElementById("app")!;
app.innerHTML = `
<header class="site-header">
  <div class="brand"><strong>Tessa</strong><span>Email &amp; HTML</span></div>
  <nav class="site-nav" aria-label="Pages">
    <a href="/">Editor</a>
    <a href="/preview.html">Preview</a>
    <a href="/email.html" aria-current="page">Email &amp; HTML</a>
    <a href="/collab.html">Collaboration</a>
  </nav>
  <div class="tabs"><button class="p" id="mode-wysiwyg" aria-pressed="true">WYSIWYG</button><button class="p" id="mode-source" aria-pressed="false">Source</button></div>
</header>
<div class="page" style="padding-bottom:0">
  <div class="page-intro">
    <h1>Email and HTML</h1>
    <p>Edit a real email template, switch to source when you need the markup, then export HTML that mail clients can use.</p>
  </div>
</div>
<main class="email-layout">
  <div>
    <div class="card email-toolbar" id="toolbar" role="toolbar" aria-label="HTML formatting">
      <div class="group">
        <button class="p" data-cmd="bold">Bold</button><button class="p" data-cmd="italic">Italic</button><button class="p" data-cmd="underline">Underline</button>
        <button class="p" data-cmd="color" data-arg="#dc2626">Red</button><button class="p" data-cmd="link" data-arg="https://example.com">Link</button><button class="p" data-cmd="unlink">Unlink</button>
        <button class="p" data-cmd="undo">Undo</button><button class="p" data-cmd="redo">Redo</button>
      </div>
      <div class="group">
        <button class="p" id="w-desktop">Desktop</button><button class="p" id="w-mobile">Mobile</button>
        <label class="check"><input type="checkbox" id="remote"> Allow remote images</label>
        <label class="check">Import EML <input type="file" id="eml" accept=".eml" aria-label="Import EML"></label>
      </div>
    </div>
    <div class="card" id="wysiwyg"></div>
    <div class="card" id="source-card" hidden><div id="source" style="height:420px;overflow:auto"></div>
      <p class="source-actions"><button class="p" id="apply">Apply source</button><button class="p" id="format">Format</button> <span id="source-info"></span></p></div>
  </div>
  <div>
    <div class="card"><h2>Mode switch</h2><div id="convert">Switch to Source to see what would change.</div></div>
    <div class="card"><h2>Email export</h2><div class="actions"><button class="p" id="export">Export email HTML</button><button class="p" id="send">Send test…</button></div><div id="export-info" class="status-line"></div><pre id="export-out"></pre></div>
    <div class="card"><h2>Import report</h2><pre id="report"></pre></div>
  </div>
</main>`;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const editor = new HtmlEditor($("wysiwyg"), { mode: "email", content: TEMPLATE, height: 520, changeDebounceMs: 100 });
let source: SourceEditor | null = null;
const showReport = () => { $("report").textContent = JSON.stringify({ conditionalComments: editor.getImportReport().conditionalComments, styleBlocks: editor.getImportReport().styleBlocks, remoteResources: editor.getImportReport().remoteResources, removed: editor.getImportReport().removed.slice(0, 20) }, null, 2); };
editor.ready.then(showReport); editor.on("imported", showReport);

document.querySelectorAll<HTMLButtonElement>("[data-cmd]").forEach((b) => b.addEventListener("mousedown", (e) => { e.preventDefault(); editor.executeCommand(b.dataset.cmd!, b.dataset.arg); }));
$("w-desktop").onclick = () => editor.setViewportWidth(null); $("w-mobile").onclick = () => editor.setViewportWidth(375);
($("remote") as HTMLInputElement).onchange = (e) => editor.setRemoteResources((e.target as HTMLInputElement).checked ? "allow" : "block");

const setMode = (m: "wysiwyg" | "source") => {
  $("mode-wysiwyg").setAttribute("aria-pressed", String(m === "wysiwyg")); $("mode-source").setAttribute("aria-pressed", String(m === "source"));
  $("source-card").hidden = m === "wysiwyg";
  if (m === "source") { source?.destroy(); $("source").innerHTML = ""; source = new SourceEditor($("source"), { value: editor.getFullHTML() }); }
};
$("mode-source").onclick = () => setMode("source"); $("mode-wysiwyg").onclick = () => setMode("wysiwyg");
$("apply").onclick = () => {
  if (!source) return; const html = source.getValue();
  try { const before = editor.getFullHTML(); const st = editor.setHTML(html); const rep = conversionReport(before, editor.getFullHTML()); $("source-info").textContent = `applied: ${st.attrs} attr, ${st.text} text, +${st.inserted}/-${st.removed} nodes`; $("convert").textContent = rep.summary; }
  catch (e: any) { $("source-info").textContent = "rejected: " + e.message; }
};
$("format").onclick = () => source && source.setValue(formatHtml(source.getValue()));
$("source").addEventListener("input", () => { $("source-info").textContent = `${diagnose(source?.getValue() ?? "").filter((d) => d.severity !== "info").length} issue(s)`; });

$("export").onclick = () => {
  const r = toEmailHtml(editor.getFullHTML(), { preheader: "Your Q3 numbers are in" });
  const counts = { error: 0, warning: 0, info: 0 }; r.validation.issues.forEach((i) => counts[i.severity]++);
  $("export-info").textContent = `${r.html.length} chars · ${counts.error} errors · ${counts.warning} warnings · ${counts.info} info · static analysis only, not a rendering test`;
  $("export-out").textContent = r.validation.issues.slice(0, 12).map((i) => `[${i.severity}] ${i.profile}: ${i.message}`).join("\n");
};
const adapter: MailboxAdapter = { sendTest: async () => { throw new Error("No mail backend in the playground"); } };
$("send").onclick = async () => {
  const r = toEmailHtml(editor.getFullHTML());
  try { await sendTestEmail(adapter, { to: ["you@example.com"], subject: "Test", html: r.html, text: r.text, inlineAttachments: r.inlineAttachments }, (s) => confirm(`Send test "${s.subject}" to ${s.to.join(", ")}?`)); } catch (e: any) { $("export-info").textContent = `${e.code}: ${e.message}`; }
};
($("eml") as HTMLInputElement).onchange = async (e) => {
  const f = (e.target as HTMLInputElement).files?.[0]; if (!f) return;
  try { const m = await importEml(await f.arrayBuffer()); editor.setHTML(m.html); $("export-info").textContent = `Imported "${m.subject}" (${Object.keys(m.cidMap).length} inline image(s)); ${m.warnings.join("; ")}`; } catch (err: any) { $("export-info").textContent = `${err.code ?? "ERR"}: ${err.message}`; }
};
(window as any).__email = { editor, toEmailHtml, getSource: () => source };
