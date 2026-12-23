import { build } from "esbuild";
import { copyFileSync, mkdirSync, renameSync, existsSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const outDir = path.join(rootDir, "dist", "server");
const uiOutDir = path.join(rootDir, "dist", "ui");

mkdirSync(outDir, { recursive: true });

// Normalize Vite output index.html -> board.html
const viteIndexHtml = path.join(uiOutDir, "index.html");
const boardHtml = path.join(uiOutDir, "board.html");
if (existsSync(viteIndexHtml)) {
  renameSync(viteIndexHtml, boardHtml);
  const sizeKb = (statSync(boardHtml).size / 1024).toFixed(1);
  console.log(`[build-server] UI bundle ready: dist/ui/board.html (${sizeKb} KiB)`);
}

// Copy sql.js WASM runtime beside server bundle
const wasmSrc = path.join(rootDir, "node_modules", "sql.js", "dist", "sql-wasm.wasm");
const wasmDest = path.join(outDir, "sql-wasm.wasm");
if (!existsSync(wasmSrc)) {
  throw new Error(`Missing sql.js WASM file at ${wasmSrc}`);
}
copyFileSync(wasmSrc, wasmDest);

await build({
  entryPoints: [path.join(rootDir, "src", "server", "index.ts")],
  outfile: path.join(outDir, "index.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  sourcemap: false,
  minify: false,
  banner: {
    js: [
      'import { createRequire as __msCreateRequire } from "node:module";',
      'import { fileURLToPath as __msFileURLToPath } from "node:url";',
      'import { dirname as __msDirname } from "node:path";',
      'const require = __msCreateRequire(import.meta.url);',
      'const __filename = __msFileURLToPath(import.meta.url);',
      'const __dirname = __msDirname(__filename);',
    ].join("\n"),
  },
  external: [
    // Optional native canvas peer dependency inside pdfjs-dist
    "canvas",
    "@napi-rs/canvas",
  ],
  logLevel: "info",
});

const serverSizeKb = (statSync(path.join(outDir, "index.mjs")).size / 1024).toFixed(1);
const wasmSizeKb = (statSync(wasmDest).size / 1024).toFixed(1);
console.log(
  `[build-server] Server bundle ready: dist/server/index.mjs (${serverSizeKb} KiB), sql-wasm.wasm (${wasmSizeKb} KiB)`
);
