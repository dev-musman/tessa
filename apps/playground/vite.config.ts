import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import fs from "node:fs";
import { createRequire } from "node:module";
const root = path.resolve(__dirname, "../..");
/** pdf.js draws PDFs with non-embedded fonts only if it can fetch its own font/CMap files: serve them in dev and copy them into the build. */
function pdfAssets() {
  const pkg = path.dirname(createRequire(path.join(__dirname, "package.json")).resolve("pdfjs-dist/package.json"));
  const dirs: Record<string, string> = { "/pdf-fonts/": path.join(pkg, "standard_fonts"), "/pdf-cmaps/": path.join(pkg, "cmaps") };
  return {
    name: "pdf-assets",
    configureServer(server: any) {
      server.middlewares.use((req: any, res: any, next: any) => {
        const url = String(req.url ?? "").split("?")[0];
        for (const [prefix, dir] of Object.entries(dirs)) if (url.startsWith(prefix)) { const f = path.join(dir, path.basename(url)); if (fs.existsSync(f) && fs.statSync(f).isFile()) { res.setHeader("Content-Type", "application/octet-stream"); res.end(fs.readFileSync(f)); return; } }
        next();
      });
    },
    generateBundle(this: any) { for (const [prefix, dir] of Object.entries(dirs)) for (const f of fs.readdirSync(dir)) if (!/^LICENSE/.test(f)) this.emitFile({ type: "asset", fileName: prefix.slice(1) + f, source: fs.readFileSync(path.join(dir, f)) }); },
  };
}
export default defineConfig({
  plugins: [react(), pdfAssets()],
  resolve: { alias: [{ find: /^@dev-usma-07\/(.*)$/, replacement: path.resolve(root, "packages/$1/src/index.ts") }] },
  build: { chunkSizeWarningLimit: 600, rollupOptions: { output: { manualChunks(id) { if (!id.includes("node_modules")) return; if (/katex/.test(id)) return "katex"; if (/highlight\.js/.test(id)) return "highlight"; if (/[\\/](prosemirror-[^\\/]+|orderedmap|rope-sequence|w3c-keyname)[\\/]/.test(id)) return "prosemirror"; if (/[\\/](yjs|y-protocols|y-prosemirror|lib0)[\\/]/.test(id)) return "yjs"; if (/react/.test(id)) return "react"; } }, input: { main: path.resolve(__dirname, "index.html"), preview: path.resolve(__dirname, "preview.html"), email: path.resolve(__dirname, "email.html"), collab: path.resolve(__dirname, "collab.html") } } },
  server: { port: 5173, fs: { allow: [root] } },
  preview: { port: 5173 },
});
