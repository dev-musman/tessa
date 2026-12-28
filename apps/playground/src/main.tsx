import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./app.css";
import { EditorUI } from "@dev-usma-07/ui";
import type { FidelityReport } from "@dev-usma-07/clipboard";
import { processClipboard, htmlToSlice } from "@dev-usma-07/clipboard";
import { createDataUrlAdapter } from "@dev-usma-07/media";
import { findReplace, formatPainter, tasks, codeHighlight, math, embeds, embedCards, gallery, wordLimit, review, permissions, type Role } from "@dev-usma-07/extras";
import { aiAssistant, type AiPlugin, type Proposal } from "@dev-usma-07/ai";
import { configurePdfImport, openPdfView, type PdfViewHandle } from "@dev-usma-07/import-export";
import pdfWorker from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import excel from "../../../fixtures/excel/budget-desktop.html?raw";
import word from "../../../fixtures/word/report.html?raw";
import docs from "../../../fixtures/google-docs/doc.html?raw";
import sheets from "../../../fixtures/google-sheets/table.html?raw";
import xss from "../../../fixtures/malicious-inputs/xss.html?raw";

configurePdfImport({ workerSrc: pdfWorker, standardFontDataUrl: "/pdf-fonts/", cMapUrl: "/pdf-cmaps/" });
const SAMPLES: [string, string][] = [["Excel (synthetic)", excel], ["Word (synthetic)", word], ["Google Docs (synthetic)", docs], ["Google Sheets (synthetic)", sheets], ["Malicious HTML", xss]];

const EMPLOYEES = [
  { id: "usr_123", type: "employee", label: "John Smith", username: "jsmith", designation: "Finance Manager", department: "Finance", url: "https://intranet.example/people/usr_123" },
  { id: "usr_124", type: "employee", label: "Jane Doe", username: "jdoe", designation: "Engineer", department: "IT" },
  { id: "usr_125", type: "employee", label: "Johnny Appleseed", username: "japple", designation: "Analyst", department: "Finance" },
  ...Array.from({ length: 25 }, (_, i) => ({ id: "usr_2" + String(i).padStart(2, "0"), type: "employee", label: "Team Member " + (i + 1), username: "tm" + (i + 1), department: "Operations" })),
];
const TICKETS = [{ id: "T-100", type: "ticket", label: "T-100 Login fails", department: "Support" }, { id: "T-101", type: "ticket", label: "T-101 Invoice export", department: "Finance" }];
const delay = (ms: number, signal: AbortSignal) => new Promise<void>((res, rej) => { const t = setTimeout(res, ms); signal.addEventListener("abort", () => { clearTimeout(t); rej(new DOMException("aborted", "AbortError")); }); });
const failNext = { current: false };
/** LOCAL FAKE "model" so the AI flow can be tried with no network and no key. It does simple string transforms. */
const fakeModel = async (r: { action: string; text: string; language?: string }) => { await new Promise((x) => setTimeout(x, 400)); const t = r.text;
  switch (r.action) { case "shorten": return t.split(/\s+/).slice(0, Math.max(3, Math.ceil(t.split(/\s+/).length / 2))).join(" ") + "…"; case "expand": return t + " (expanded with more detail by the demo model)"; case "fix-grammar": return t.replace(/\bteh\b/g, "the").replace(/\s{2,}/g, " "); case "translate": return "[" + (r.language ?? "xx") + "] " + t; case "summarize": return "Summary: " + t.slice(0, 40); default: return "<p><b>Rewritten:</b> " + t + "</p><script>alert(1)</script>"; } };
const ai: AiPlugin = aiAssistant({ providerName: "Demo (local fake, no network)", adapter: async (r) => { const out = await fakeModel(r); return r.action === "rewrite" ? { html: out } : out; }, confirm: (info) => window.confirm("Send this text to " + info.provider + "?\n\n" + info.text.slice(0, 300)) });

const PLUGIN_KEYS = ["find", "painter", "tasks", "code", "math", "embeds", "gallery", "ai", "comments", "track", "revisions"] as const;
const PLUGIN_LABEL: Record<(typeof PLUGIN_KEYS)[number], string> = { find: "Find & replace", painter: "Format painter", tasks: "Checklists", code: "Code highlighting", math: "Formulas (KaTeX)", embeds: "Video / audio", gallery: "Image gallery", ai: "AI assistant (demo)", comments: "Comments", track: "Suggesting mode", revisions: "Version history" };
type Cfg = { theme: "light" | "dark" | "auto"; toolbar: boolean; statusBar: boolean; readOnly: boolean; spellcheck: boolean; maxWords: number; role: Role; plugins: Record<(typeof PLUGIN_KEYS)[number], boolean> };
const DEFAULT_CFG: Cfg = { theme: "light", toolbar: true, statusBar: true, readOnly: false, spellcheck: true, maxWords: 0, role: "editor", plugins: Object.fromEntries(PLUGIN_KEYS.map((k) => [k, true])) as Cfg["plugins"] };
const loadCfg = (): Cfg => { try { const c = JSON.parse(localStorage.getItem("ue-cfg") ?? "null"); return c ? { ...DEFAULT_CFG, ...c, plugins: { ...DEFAULT_CFG.plugins, ...c.plugins } } : DEFAULT_CFG; } catch { return DEFAULT_CFG; } };

function App() {
  const [cfg, setCfg] = useState<Cfg>(loadCfg); const lastHtml = useRef<string | null>(null);
  const set = (p: Partial<Cfg>) => setCfg((c) => { const n = { ...c, ...p }; localStorage.setItem("ue-cfg", JSON.stringify(n)); return n; });
  const setPlugin = (k: (typeof PLUGIN_KEYS)[number], on: boolean) => set({ plugins: { ...cfg.plugins, [k]: on } });
  const host = useRef<HTMLDivElement>(null);
  const ui = useRef<EditorUI | null>(null);
  const [report, setReport] = useState<FidelityReport | null>(null);
  const [html, setHtml] = useState(""); const [json, setJson] = useState(""); const [tab, setTab] = useState<"html" | "json" | "refs">("html");
  const [refs, setRefs] = useState(""); const [lastErr, setLastErr] = useState("");
  const [status, setStatus] = useState("");
  const [props, setProps] = useState<Proposal[]>([]); const [aiErr, setAiErr] = useState("");
  useEffect(() => ai.on("proposal", () => setProps(ai.proposals())), []);
  const runAi = (a: string) => { setAiErr(""); ai.run(a as any, { language: "French" }).catch((e) => setAiErr(e.code + ": " + e.message)); };
  const [conv, setConv] = useState<{ format: string; direction: string; issues: { severity: string; code: string; message: string; count?: number }[] } | null>(null);

  useEffect(() => {
    const dataUrl = createDataUrlAdapter({ delayMs: 600 });
    const u = new EditorUI(host.current!, {
      theme: cfg.theme, toolbar: cfg.toolbar, statusBar: cfg.statusBar, readOnly: cfg.readOnly, spellcheck: cfg.spellcheck, author: "Playground user",
      content: lastHtml.current ?? undefined,
      plugins: [
        ...(cfg.plugins.ai ? [ai] : []), ...(cfg.plugins.find ? [findReplace()] : []), ...(cfg.plugins.painter ? [formatPainter()] : []), ...(cfg.plugins.tasks ? [tasks()] : []), ...(cfg.plugins.code ? [codeHighlight()] : []),
        ...(cfg.plugins.math ? [math()] : []), ...(cfg.plugins.embeds ? [embeds({}), embedCards()] : []), ...(cfg.plugins.gallery ? [gallery()] : []), ...(cfg.maxWords > 0 ? [wordLimit({ maxWords: cfg.maxWords })] : []),
        ...(cfg.plugins.comments || cfg.plugins.track || cfg.plugins.revisions ? review({ author: "Playground user" }).plugins.filter((p) => (p.name === "comments" ? cfg.plugins.comments : p.name === "track-changes" ? cfg.plugins.track : cfg.plugins.revisions)) : []),
        ...(cfg.role !== "editor" ? [permissions({ role: cfg.role })] : []),
      ],
      placeholder: "Paste from Word, Excel or Google Docs… or type @ to mention", paste: { defaultMode: "keep-source" },
      mentions: { triggers: [
        { character: "@", entityType: "employee", debounceMs: 120, pageSize: 8, search: async (q, { signal, cursor }) => { await delay(150, signal); const all = EMPLOYEES.filter((e) => (e.label + e.username).toLowerCase().includes(q.toLowerCase())); const start = cursor ? +cursor : 0; const items = all.slice(start, start + 8); return { items, nextCursor: start + 8 < all.length ? String(start + 8) : null }; } },
        { character: "#", entityType: "ticket", debounceMs: 120, search: async (q) => TICKETS.filter((t) => t.label.toLowerCase().includes(q.toLowerCase())) },
      ] },
      media: { compress: false, upload: (file, ctx) => { if (failNext.current) { failNext.current = false; return Promise.reject(new Error("Simulated server error (503)")); } return dataUrl(file, ctx); }, allowedFileTypes: ["application/pdf", "text/plain", "text/csv"] },
      links: { defaultTarget: "_blank" },
    });
    ui.current = u; (window as any).__editor = u.editor;
    const sync = () => { setRefs(JSON.stringify({ mentions: u.editor.getMentions(), assets: u.editor.getAssets().map((a) => ({ ...a, url: a.url && a.url.length > 60 ? a.url.slice(0, 40) + "…" : a.url })) }, null, 1)); setHtml(u.editor.getHTML()); setJson(JSON.stringify(u.editor.getJSON(), null, 1)); };
    const o3 = u.editor.on("error", (e) => setLastErr(e.code + ": " + e.message)), o4 = u.editor.on("upload", sync);
    const o1 = u.editor.on("change", sync), o2 = u.editor.on("paste", ({ report }) => setReport(report));
    sync();
    const o5 = u.editor.on("change", ({ envelope }) => { lastHtml.current = envelope.html; });
    return () => { o1(); o2(); o3(); o4(); o5(); lastHtml.current = u.editor.getHTML(); u.destroy(); ui.current = null; };
  }, [cfg]);

  const simulate = (h: string) => {
    const ed = ui.current!.editor; ed.focus();
    const res = processClipboard({ html: h, text: null, rtf: null, files: [], types: ["text/html"] });
    setReport(res.report);
    if (res.kind === "html") ed.view.dispatch(ed.view.state.tr.replaceSelection(htmlToSlice(res.html)).scrollIntoView());
  };
  const save = async () => { try { const env = await ui.current!.editor.save(); localStorage.setItem("ue-draft", JSON.stringify(env)); setStatus(`Saved revision ${env.revision}`); } catch (e: any) { setStatus(`Not saved: ${e.code ?? e.message}`); } };
  const reload = () => { const d = localStorage.getItem("ue-draft"); if (!d) return setStatus("No saved draft"); ui.current!.editor.setJSON(JSON.parse(d)); setStatus("Reloaded from saved envelope"); };
  const exportFile = async (fmt: "docx" | "xlsx" | "markdown") => { try { const r = await ui.current!.editor.exportAs(fmt, { title: "Export" }); setConv(r.report as any); const b = new Blob([r.data as BlobPart], { type: r.mime }); const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = "export." + r.extension; a.click(); URL.revokeObjectURL(a.href); } catch (e: any) { setStatus("Export failed: " + e.message); } };
  // PDF view: the original pages are drawn next to the editable import so the two can be compared
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null); const [pdfInfo, setPdfInfo] = useState(""); const pdfBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!pdfBytes || !pdfBox.current) return; let dead = false; let handle: PdfViewHandle | null = null; setPdfInfo("Rendering…");
    openPdfView(pdfBox.current, pdfBytes, { scale: 1.1 }).then((h) => { if (dead) h.destroy(); else { handle = h; setPdfInfo(h.numPages + " page" + (h.numPages === 1 ? "" : "s") + (h.shown < h.numPages ? ` (showing ${h.shown})` : "")); } }).catch((e) => { if (!dead) setPdfInfo("PDF view failed: " + e.message); });
    return () => { dead = true; handle?.destroy(); };
  }, [pdfBytes]);
  const importFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      const ab = await f.arrayBuffer(); const head = new Uint8Array(ab, 0, Math.min(5, ab.byteLength)); const isPdf = head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46;
      setConv(await ui.current!.editor.importFile({ name: f.name, arrayBuffer: async () => ab.slice(0) }, { mode: "replace" }) as any); setStatus("Imported " + f.name);
      setPdfBytes(isPdf ? new Uint8Array(ab) : null);
    } catch (e: any) { setStatus("Import failed: " + e.message); }
  };
  const download = () => { const b = new Blob([ui.current!.editor.getFullHTML("Export")], { type: "text/html" }); const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = "export.html"; a.click(); URL.revokeObjectURL(a.href); };

  return (<>
    <header className="site-header">
      <div className="brand"><strong>Tessa</strong><span>Playground</span></div>
      <nav className="site-nav" aria-label="Pages">
        <a href="/" aria-current="page">Editor</a>
        <a href="/preview.html">Preview</a>
        <a href="/email.html">Email &amp; HTML</a>
        <a href="/collab.html">Collaboration</a>
      </nav>
    </header>
    <div className="page" style={{ paddingBottom: 0 }}>
      <div className="page-intro">
        <h1>Editor playground</h1>
        <p>Paste, import, mention people, and inspect the saved HTML. Changing configuration rebuilds the editor and keeps your text.</p>
      </div>
    </div>
    <main className="page playground-main">
        <div className="card"><h2>Editor</h2><div ref={host} data-testid="editor-host" />
          <div className="actions" style={{ marginTop: 12 }}>
            <button className="p" onClick={save} data-testid="save">Save</button>
            <button className="p" onClick={reload} data-testid="reload">Reload saved</button>
            <button className="p" onClick={download}>Export HTML</button>
            <label className="check"><input type="checkbox" data-testid="fail-next" onChange={(e) => { failNext.current = e.target.checked; }} /> Fail next upload</label>
          </div>
          <div className="status-line"><span data-testid="status">{status}</span> <span data-testid="error" className="err">{lastErr}</span></div>
        </div>
        {pdfBytes && <div className="card" data-testid="pdf-view"><h2>Original PDF</h2>
          <div className="actions" style={{ marginBottom: 8 }}><span data-testid="pdf-info" className="hint">{pdfInfo}</span><button className="p" data-testid="pdf-close" onClick={() => setPdfBytes(null)}>Close PDF view</button></div>
          <div ref={pdfBox} className="pdf-scroll" /></div>}
      <div className="layout">
      <div>
        <div className="card" data-testid="files"><h2>Files &amp; language</h2>
          <div className="actions">
            <button className="p" onClick={() => exportFile("docx")}>Export DOCX</button>
            <button className="p" onClick={() => exportFile("xlsx")}>Export XLSX</button>
            <button className="p" onClick={() => exportFile("markdown")}>Export Markdown</button>
          </div>
          <div className="field-row">
            <label>Import <input type="file" data-testid="import" accept=".docx,.xlsx,.xlsm,.doc,.xls,.csv,.tsv,.rtf,.pdf,.md,.markdown,.html,.htm,.txt" onChange={(e) => { void importFile(e.target.files?.[0]); e.target.value = ""; }} /></label>
            <label>Language <select data-testid="locale" onChange={(e) => ui.current!.setLocale(e.target.value)}><option value="en">English</option><option value="es">Español</option><option value="fr">Français</option><option value="de">Deutsch</option><option value="ar">العربية</option></select></label>
          </div>
          {conv && <div data-testid="conversion-report" style={{ marginTop: 10 }}><b>{conv.direction} {conv.format}</b>: {conv.issues.length === 0 ? "everything was carried over" : <ul>{conv.issues.map((i) => <li key={i.code}>[{i.severity}] {i.message}{i.count ? " ×" + i.count : ""}</li>)}</ul>}</div>}
        </div>
        <div className="card" data-testid="ai"><h2>AI assistant (demo model)</h2>
          <p className="lead-note">Select text, then choose an action. You confirm before anything is sent. The demo model is local; rewrite returns a script tag so you can see sanitising.</p>
          <div className="actions">
            {["rewrite", "shorten", "expand", "fix-grammar", "translate", "summarize", "continue"].map((a) => <button key={a} className="p" onClick={() => runAi(a)}>{a}</button>)}
            <button className="p" onClick={() => ai.cancel()}>Cancel</button>
          </div>
          {aiErr && <div role="alert" className="err" style={{ marginTop: 8 }}>{aiErr}</div>}
          <ul>{props.slice(-5).reverse().map((p) => <li key={p.id}>{p.action} — <b>{p.status}</b>{p.status === "ready" && <> <button className="p" onClick={() => { try { ai.accept(p.id); } catch (e: any) { setAiErr(e.code + ": " + e.message); } }}>Accept</button><button className="p" onClick={() => ai.reject(p.id)}>Reject</button></>}{p.suggestion && <div><em>{p.suggestion.slice(0, 160)}</em></div>}{p.removed.length > 0 && <div>sanitised away: {p.removed.join(", ")}</div>}</li>)}</ul></div>
        <div className="card"><h2>Simulate paste</h2>
          <p className="lead-note">These buttons insert synthetic fixtures. A normal paste from Word, Excel, or Google Docs works in the editor too.</p>
          <div className="actions">{SAMPLES.map(([n, h]) => <button key={n} className="p" onClick={() => simulate(h)}>{n}</button>)}</div>
        </div>
      </div>
      <div>
        <div className="card" data-testid="diagnostics"><h2>Clipboard diagnostics</h2>
          {!report ? <p className="hint">Paste something to inspect it. Raw clipboard data is never stored.</p> : <>
            <div>Source: <b>{report.source}</b> ({Math.round(report.confidence * 100)}%) · mode {report.mode}</div>
            <div>MIME types: {report.mimeTypes.join(", ") || "—"}</div>
            <h2 style={{ marginTop: 8 }}>Preserved</h2><ul>{Object.entries(report.preserved).map(([k, v]) => <li key={k}>{k}: {v}</li>)}</ul>
            <h2>Normalized</h2><ul>{report.normalized.map((n, i) => <li key={i}>{n.category}: {n.detail}</li>)}</ul>
            <h2>Unsupported / unavailable</h2><ul>{[...report.unsupported, ...report.unavailable].map((n, i) => <li key={i}>{n.category}: {n.detail}</li>)}</ul>
            <h2>Security removals ({report.securityRemoved.length})</h2><ul>{report.securityRemoved.map((r, i) => <li key={i}>{r.kind} {r.name} — {r.reason}</li>)}</ul></>}</div>
        <div className="card">
          <div className="tabs" aria-label="Document inspector">
            <button className="p" aria-pressed={tab === "html"} onClick={() => setTab("html")}>HTML output</button>
            <button className="p" aria-pressed={tab === "json"} onClick={() => setTab("json")}>Native JSON</button>
            <button className="p" aria-pressed={tab === "refs"} onClick={() => setTab("refs")}>Mentions &amp; assets</button>
          </div>
          <pre data-testid="inspector" tabIndex={0} aria-label="Document inspector">{tab === "html" ? html : tab === "json" ? json : refs}</pre>
        </div>
      <aside className="card config" data-testid="config" aria-label="Editor configuration">
        <h2>Configuration</h2>
        <label className="field">Theme <select data-testid="cfg-theme" value={cfg.theme} onChange={(e) => set({ theme: e.target.value as Cfg["theme"] })}><option value="light">Light</option><option value="dark">Dark</option><option value="auto">Follow system</option></select></label>
        <label className="field">User role <select data-testid="cfg-role" value={cfg.role} onChange={(e) => set({ role: e.target.value as Role })}><option value="editor">Editor</option><option value="suggester">Suggester</option><option value="commenter">Commenter</option><option value="viewer">Viewer</option></select></label>
        <label className="check"><input type="checkbox" checked={cfg.toolbar} onChange={(e) => set({ toolbar: e.target.checked })} /> Toolbar</label>
        <label className="check"><input type="checkbox" checked={cfg.statusBar} onChange={(e) => set({ statusBar: e.target.checked })} /> Status bar</label>
        <label className="check"><input type="checkbox" checked={cfg.readOnly} onChange={(e) => set({ readOnly: e.target.checked })} /> Read-only</label>
        <label className="check"><input type="checkbox" checked={cfg.spellcheck} onChange={(e) => set({ spellcheck: e.target.checked })} /> Browser spell-check</label>
        <label className="field">Word limit (0 = none) <input type="number" min={0} max={100000} value={cfg.maxWords} data-testid="cfg-words" onChange={(e) => set({ maxWords: Math.max(0, Number(e.target.value) || 0) })} /></label>
        <h2 style={{ marginTop: 12 }}>Plugins</h2>
        {PLUGIN_KEYS.map((k) => <label className="check" key={k}><input type="checkbox" data-testid={"cfg-plugin-" + k} checked={cfg.plugins[k]} onChange={(e) => setPlugin(k, e.target.checked)} /> {PLUGIN_LABEL[k]}</label>)}
        <p className="hint">Changing an option rebuilds the editor and keeps your text. Roles are enforced in the browser only; a real product enforces them on the server.</p>
        <button className="p" style={{ marginTop: 10 }} onClick={() => { localStorage.removeItem("ue-cfg"); setCfg(DEFAULT_CFG); }}>Reset</button>
      </aside>
      </div>
      </div>
    </main></>);
}
createRoot(document.getElementById("root")!).render(<App />);
