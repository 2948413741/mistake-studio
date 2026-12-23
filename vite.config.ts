import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Strips legacy .ttf and .woff KaTeX font sources so only compact .woff2 fonts
 * are base64-inlined into the single-file MCP App HTML bundle (well under 2 MiB
 * and zero external CDN requests).
 */
function stripLegacyKatexFonts(): Plugin {
  return {
    name: "strip-legacy-katex-fonts",
    enforce: "pre",
    transform(code, id) {
      if (id.includes("katex") && id.endsWith(".css")) {
        const cleaned = code.replace(
          /src:url\(fonts\/([^)]+\.woff2)\)\s*format\("woff2"\)(?:,url\([^)]+\)\s*format\("[^"]+"\))*/g,
          'src:url(fonts/$1) format("woff2")'
        );
        return { code: cleaned, map: null };
      }
      return null;
    },
  };
}

export default defineConfig({
  root: path.resolve(__dirname, "src/ui"),
  plugins: [stripLegacyKatexFonts(), react(), viteSingleFile()],
  build: {
    outDir: path.resolve(__dirname, "dist/ui"),
    emptyOutDir: true,
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    rollupOptions: {
      input: path.resolve(__dirname, "src/ui/index.html"),
      output: {
        inlineDynamicImports: true,
      },
    },
  },
  server: {
    port: 5173,
  },
});
