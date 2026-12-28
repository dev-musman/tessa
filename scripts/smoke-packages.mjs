// Uses @dev-usma-07/tessa the way a customer does: installs the packed tarball (or a published version) into an empty project, then
//   1. loads every entry point in Node, 2. type-checks TypeScript code against it, 3. builds a Vite + React app and drives Excel import → edit → export in Chromium.
// Usage: node scripts/smoke-packages.mjs [--registry]     --registry tests the version already on npm instead of dist/packages/tessa
import { execSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const built = path.join(root, "dist", "packages", "tessa"); const { version } = JSON.parse(fs.readFileSync(path.join(built, "package.json"), "utf8"));
// real path: on Windows os.tmpdir() can be an 8.3 name (C:\Users\MUHAMM~1), which makes Vite bundle two copies of modules such as React
const dir = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), "tessa-smoke-"));
const run = (c) => execSync(c, { cwd: dir, stdio: "inherit" });
const write = (f, s) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), s); };
const check = (ok, what) => { if (!ok) throw new Error("smoke failed: " + what); console.log("  ok  " + what); };

let spec = version;
if (!process.argv.includes("--registry")) { execSync(`npm pack --pack-destination "${dir}" --silent`, { cwd: built, stdio: "ignore" }); spec = "file:./" + fs.readdirSync(dir).find((f) => f.endsWith(".tgz")); }
console.log(`testing @dev-usma-07/tessa ${spec} in ${dir}`);
write("package.json", JSON.stringify({ name: "smoke", type: "module", private: true, dependencies: { "@dev-usma-07/tessa": spec, react: "^18.3.0", "react-dom": "^18.3.0", vue: "^3.5.0" }, devDependencies: { "@types/react": "^18.3.0", "@types/react-dom": "^18.3.0", jsdom: "^25.0.0", typescript: "^5.6.0", vite: "^6.0.0" } }));
run("npm install --no-audit --no-fund --loglevel=error");
check(fs.readdirSync(path.join(dir, "node_modules", "@dev-usma-07")).join() === "tessa", "one install, no other @dev-usma-07 packages");

write("node.mjs", `import { JSDOM } from "jsdom";
const dom = new JSDOM("<!doctype html><body><div id=h></div></body>", { pretendToBeVisual: true });
for (const k of Object.getOwnPropertyNames(dom.window)) { if (k in globalThis) continue; try { globalThis[k] = dom.window[k]; } catch {} }
globalThis.window = dom.window; globalThis.document = dom.window.document;
const t = await import("@dev-usma-07/tessa"); const r = await import("@dev-usma-07/tessa/react"); const v = await import("@dev-usma-07/tessa/vue"); const s = await import("@dev-usma-07/tessa/server");
const fail = (m) => { console.error("smoke failed: " + m); process.exit(1); };
if (!r.TessaView || !v.TessaView || !v.TessaEditor || !Object.keys(s).length) fail("framework or server entry point is empty");
const ui = new t.EditorUI("#h", { content: "<table><tbody><tr><td><p>Pen</p></td><td><p>3</p></td></tr></tbody></table>", plugins: [...t.extras().plugins, ...t.review().plugins] });
if (!document.querySelector(".ue-toolbar")) fail("no toolbar");
const x = await ui.editor.exportAs("xlsx"); const back = await t.importFile({ name: "a.xlsx", arrayBuffer: async () => x.data });
if (back.kind !== "xlsx" || !/data-ue-value="3"/.test(back.html)) fail("Excel round trip: " + back.html);
if (!String((await ui.editor.exportAs("csv")).data).includes("Pen,3")) fail("CSV export"); if (!(await ui.editor.exportAs("docx")).data.byteLength) fail("Word export");
ui.destroy(); process.exit(0);`);
run("node node.mjs"); check(true, "Node: all entry points, Excel, CSV and Word");

write("tsconfig.json", JSON.stringify({ compilerOptions: { target: "ES2022", module: "ESNext", moduleResolution: "Bundler", strict: true, noEmit: true, jsx: "react-jsx", skipLibCheck: true, lib: ["ES2022", "DOM", "DOM.Iterable"], types: [] }, include: ["src"] }));
write("src/main.tsx", `import { useState } from "react";
import { createRoot } from "react-dom/client";
import type { EditorUI } from "@dev-usma-07/tessa";
import { extras, review } from "@dev-usma-07/tessa";
import { TessaView } from "@dev-usma-07/tessa/react";
export type Check = Parameters<EditorUI["exportFile"]>[0];
export const good: Check = "xlsx";
// @ts-expect-error unknown formats must be rejected: proves the shipped types are real and not "any"
export const bad: Check = "nope";
const options = { plugins: [...extras().plugins, ...review().plugins], exportName: "report" };
function App() { const [html, setHtml] = useState(""); return <><TessaView value={html} onChange={setHtml} onReady={(e) => { (window as any).editor = e; }} options={options} /><pre id="out">{html}</pre></>; }
createRoot(document.getElementById("root")!).render(<App />);`);
write("src/vue-check.ts", `import { TessaEditor, TessaView } from "@dev-usma-07/tessa/vue";
export const same = TessaEditor === TessaView;`);
write("index.html", `<!doctype html><html><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>`);
run("npx tsc -p tsconfig.json"); run("npx tsc -p tsconfig.json --moduleResolution NodeNext --module NodeNext"); check(true, "TypeScript: declarations resolve (Bundler and NodeNext)");
run("npx vite build --logLevel error"); check(true, "Vite production build");

const { chromium } = createRequire(import.meta.url)("@playwright/test"); const ExcelJS = createRequire(path.join(dir, "package.json"))("exceljs");
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const srv = http.createServer((q, a) => { const f = path.join(dir, "dist", q.url === "/" ? "index.html" : q.url.split("?")[0]); if (!fs.existsSync(f)) { a.writeHead(404); a.end(); return; } a.writeHead(200, { "content-type": mime[path.extname(f)] ?? "application/octet-stream" }); a.end(fs.readFileSync(f)); });
await new Promise((r) => srv.listen(0, "127.0.0.1", r)); const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } }); const errors = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${srv.address().port}/`); await page.waitForSelector(".ue-toolbar");
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet("Budget");
  ws.columns = [{ width: 18 }, { width: 10 }, { width: 12 }, { width: 14 }, { width: 14 }];
  ws.addRow(["Item", "Qty", "Price", "Total", "Date"]); ws.addRow(["Pens", 3, 1.5, { formula: "B2*C2", result: 4.5 }, new Date(Date.UTC(2024, 2, 5))]); ws.addRow(["Paper", 10, 4.25, { formula: "B3*C3", result: 42.5 }, new Date(Date.UTC(2024, 3, 9))]);
  ws.addRow(["Sum", null, null, { formula: "SUM(D2:D3)", result: 47 }]); ws.mergeCells("A4:C4");
  ws.getRow(1).eachCell((c) => { c.font = { bold: true, color: { argb: "FFFFFFFF" } }; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF217346" } }; });
  for (const r of [2, 3, 4]) { ws.getCell(r, 3).numFmt = ws.getCell(r, 4).numFmt = '"$"#,##0.00'; ws.getCell(r, 5).numFmt = "dd/mm/yyyy"; } ws.getCell("A4").alignment = { horizontal: "right" };
  const pick = async (name, buffer) => { const [c] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: /^Import file/ }).click()]); await c.setFiles({ name, mimeType: "application/octet-stream", buffer }); };
  const save = async (v) => { const [d] = await Promise.all([page.waitForEvent("download"), page.getByLabel("Export", { exact: true }).selectOption(v)]); return { name: d.suggestedFilename(), data: fs.readFileSync(await d.path()) }; };
  await pick("budget.xlsx", Buffer.from(await wb.xlsx.writeBuffer())); await page.waitForSelector(".ProseMirror table");
  check((await page.locator(".ProseMirror td").allTextContents()).join("|") === "Item|Qty|Price|Total|Date|Pens|3|$1.50|$4.50|05/03/2024|Paper|10|$4.25|$42.50|09/04/2024|Sum|$47.00|", "Chromium: Excel file imported from the toolbar");
  await page.locator(".ProseMirror td", { hasText: /^3$/ }).dblclick(); await page.keyboard.type("7");
  check((await page.locator(".ProseMirror td").nth(6).textContent()) === "7", "Chromium: cell edited by typing");
  fs.mkdirSync(path.join(root, "test-results"), { recursive: true }); await page.screenshot({ path: path.join(root, "test-results", "smoke-excel.png") });
  const x = await save("xlsx"); const o = new ExcelJS.Workbook(); await o.xlsx.load(x.data); const s = o.worksheets[0];
  check(x.name === "report.xlsx" && s.getCell("B2").value === 7, "Chromium: exported workbook has the edited number");
  check(s.getCell("D2").value.formula === "B2*C2" && s.getCell("D4").value.formula === "SUM(D2:D3)" && s.getCell("E2").value instanceof Date && s.getCell("A1").fill.fgColor.argb === "FF217346" && s.getCell("B4").isMerged, "Chromium: formulas, dates, colours and merges survive");
  check((await save("csv")).data.toString("utf8").includes("Pens,7,$1.50"), "Chromium: CSV export"); check((await save("docx")).data.subarray(0, 2).toString() === "PK", "Chromium: Word export");
  await pick("more.csv", Buffer.from("name,qty\nInk,2\n")); await page.waitForFunction(() => document.querySelectorAll(".ProseMirror > table, .ProseMirror > .tableWrapper").length === 2);
  check((await page.locator(".ProseMirror table table").count()) === 0, "Chromium: second file added after the first table");
  await pick("old.xls", fs.readFileSync(path.join(root, "fixtures", "legacy", "SimpleWithStyling.xls"))); await page.waitForFunction(() => document.querySelectorAll(".ProseMirror table").length >= 3); check(true, "Chromium: legacy .xls import");
  await page.waitForFunction(() => document.querySelector("#out").textContent.includes("Ink"), null, { timeout: 5000 }); check(true, "Chromium: React onChange receives the content"); /* change events are debounced */ check(!errors.length, "Chromium: no page errors " + errors.join("; "));

  write("src/vue-main.ts", `import { createApp, h, ref } from "vue";
import { TessaEditor } from "@dev-usma-07/tessa/vue";
const html = ref("<p>Hello Vue</p>");
createApp({ setup() { return () => h("div", [h(TessaEditor, { modelValue: html.value, "onUpdate:modelValue": (v: string) => { html.value = v; } }), h("pre", { id: "out" }, html.value)]); } }).mount("#app");`);
  write("index.html", `<!doctype html><html><body><div id="app"></div><script type="module" src="/src/vue-main.ts"></script></body></html>`);
  run("npx vite build --logLevel error"); check(true, "Vite Vue production build");
  const vueErrors = []; page.removeAllListeners("pageerror"); page.on("pageerror", (e) => vueErrors.push(e.message));
  await page.goto(`http://127.0.0.1:${srv.address().port}/`); await page.waitForSelector(".ue-toolbar");
  check((await page.locator(".ProseMirror").textContent())?.includes("Hello Vue") === true, "Chromium: Vue editor rendered v-model content");
  await page.locator(".ProseMirror").click(); await page.keyboard.press("End"); await page.keyboard.type("!");
  await page.waitForFunction(() => document.querySelector("#out")?.textContent?.includes("Hello Vue!"), null, { timeout: 5000 });
  check(true, "Chromium: Vue v-model updates after typing"); check(!vueErrors.length, "Chromium: Vue app has no page errors " + vueErrors.join("; "));
} finally { await browser.close(); srv.close(); }
fs.rmSync(dir, { recursive: true, force: true }); console.log("package smoke OK");
