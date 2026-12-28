// Builds a clean Angular consumer against the packed @dev-usma-07/tessa tarball and runs a production AOT `ng build`.
// Usage: node scripts/smoke-angular.mjs [--registry]
import { execSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const built = path.join(root, "dist", "packages", "tessa");
const { version } = JSON.parse(fs.readFileSync(path.join(built, "package.json"), "utf8"));
const dir = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), "tessa-ng-"));
const run = (c) => execSync(c, { cwd: dir, stdio: "inherit" });
const write = (f, s) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), s); };
const check = (ok, what) => { if (!ok) throw new Error("angular smoke failed: " + what); console.log("  ok  " + what); };

let spec = version;
if (!process.argv.includes("--registry")) {
  execSync(`npm pack --pack-destination "${dir}" --silent`, { cwd: built, stdio: "ignore" });
  spec = "file:./" + fs.readdirSync(dir).find((f) => f.endsWith(".tgz"));
}
console.log(`testing Angular production build of @dev-usma-07/tessa ${spec} in ${dir}`);
write("package.json", JSON.stringify({
  name: "tessa-ng",
  private: true,
  type: "module",
  dependencies: {
    "@dev-usma-07/tessa": spec,
    "@angular/common": "^19.2.0",
    "@angular/compiler": "^19.2.0",
    "@angular/core": "^19.2.0",
    "@angular/forms": "^19.2.0",
    "@angular/platform-browser": "^19.2.0",
    rxjs: "^7.8.0",
    "zone.js": "^0.15.0",
  },
  devDependencies: {
    "@angular/build": "^19.2.0",
    "@angular/cli": "^19.2.0",
    "@angular/compiler-cli": "^19.2.0",
    typescript: "^5.6.0",
  },
}));
run("npm install --no-audit --no-fund --loglevel=error");

const packedTypes = fs.readFileSync(path.join(dir, "node_modules", "@dev-usma-07", "tessa", "types", "angular", "index.d.ts"), "utf8");
check(packedTypes.includes("ɵcmp") && packedTypes.includes("true"), "published Angular declarations expose standalone ɵcmp metadata");
check(/export declare class IpsEditorComponent/.test(packedTypes), "IpsEditorComponent is declared as a class");

write("tsconfig.json", JSON.stringify({ compilerOptions: { target: "ES2022", module: "ES2022", moduleResolution: "bundler", strict: true, experimentalDecorators: true, skipLibCheck: true, lib: ["ES2022", "DOM"] } }, null, 2));
write("tsconfig.app.json", JSON.stringify({ extends: "./tsconfig.json", compilerOptions: { outDir: "./out-tsc/app", types: [] }, files: ["src/main.ts"], angularCompilerOptions: { strictTemplates: true } }, null, 2));
write("angular.json", JSON.stringify({
  $schema: "./node_modules/@angular/cli/lib/config/schema.json",
  version: 1,
  projects: {
    "tessa-ng": {
      projectType: "application",
      root: "",
      sourceRoot: "src",
      architect: {
        build: {
          builder: "@angular/build:application",
          options: {
            outputPath: "dist/tessa-ng",
            index: "src/index.html",
            browser: "src/main.ts",
            polyfills: ["zone.js"],
            tsConfig: "tsconfig.app.json",
          },
          configurations: {
            production: { optimization: true, outputHashing: "all" },
            development: { optimization: false, sourceMap: true },
          },
          defaultConfiguration: "production",
        },
      },
    },
  },
}, null, 2));
write("src/index.html", `<!doctype html><html><body><app-root></app-root></body></html>`);
write("src/main.ts", `import { bootstrapApplication } from "@angular/platform-browser";
import { AppComponent } from "./app.component";
bootstrapApplication(AppComponent).catch((err) => console.error(err));`);
write("src/app.component.ts", `import { Component } from "@angular/core";
import { FormControl, FormsModule, ReactiveFormsModule } from "@angular/forms";
import { IpsEditorComponent } from "@dev-usma-07/tessa/angular";

@Component({
  selector: "app-root",
  standalone: true,
  imports: [FormsModule, ReactiveFormsModule, IpsEditorComponent],
  template: \`
    <ips-editor [(ngModel)]="html"></ips-editor>
    <ips-editor [formControl]="ctl"></ips-editor>
    <pre id="model">{{ html }}</pre>
  \`,
})
export class AppComponent {
  html = "<p>Hello Angular</p>";
  ctl = new FormControl("<p>Reactive Angular</p>");
}
`);

run("npx ng build --configuration production");
const out = path.join(dir, "dist", "tessa-ng", "browser");
const fallback = path.join(dir, "dist", "tessa-ng");
const builtDir = fs.existsSync(path.join(out, "index.html")) ? out : fallback;
check(fs.existsSync(path.join(builtDir, "index.html")), "production build wrote index.html");
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const srv = http.createServer((q, a) => { const f = path.join(builtDir, q.url === "/" ? "index.html" : decodeURIComponent(String(q.url).split("?")[0])); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { a.writeHead(404); a.end(); return; } a.writeHead(200, { "content-type": mime[path.extname(f)] ?? "application/octet-stream" }); a.end(fs.readFileSync(f)); });
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const { chromium } = createRequire(import.meta.url)("@playwright/test");
const browser = await chromium.launch();
try {
  const page = await browser.newPage(); const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${srv.address().port}/`);
  await page.waitForSelector(".ue-toolbar", { timeout: 15000 });
  check((await page.locator(".ProseMirror").count()) === 2, "production app rendered ngModel and reactive-form editors");
  check((await page.locator(".ProseMirror").nth(0).textContent())?.includes("Hello Angular") === true, "ngModel editor showed its initial HTML");
  check((await page.locator(".ProseMirror").nth(1).textContent())?.includes("Reactive Angular") === true, "reactive form editor showed its initial HTML");
  await page.locator(".ProseMirror").first().click(); await page.keyboard.press("End"); await page.keyboard.type("!");
  await page.waitForFunction(() => document.querySelector("#model")?.textContent?.includes("Hello Angular!"), null, { timeout: 5000 });
  check(true, "ngModel updated after typing");
  check(!errors.length, "production app has no page errors " + errors.join("; "));
} finally { await browser.close(); srv.close(); }
console.log("angular production smoke OK");
