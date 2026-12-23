import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Jimp, JimpMime } from "jimp";
import { PDFDocument } from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import type { MistakeDatabase } from "./db.js";
import type { MarkdownMirror } from "./markdown-mirror.js";
import type { Asset } from "./types.js";
import { expandHomeDir, makeId, sanitizeSegment } from "./utils.js";

export interface CropBBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CropImageOptions {
  sourcePath: string;
  bbox: CropBBox;
  normalized?: boolean;
  label?: string;
}

export async function cropQuestionImage(
  db: MistakeDatabase,
  mirror: MarkdownMirror,
  options: CropImageOptions
): Promise<Asset> {
  const src = expandHomeDir(options.sourcePath);
  if (!existsSync(src)) {
    throw new Error(`Source image not found: ${src}`);
  }
  const image = await Jimp.read(src);
  const imgW = image.bitmap.width;
  const imgH = image.bitmap.height;

  const isNorm = options.normalized !== false;
  const rawX = isNorm ? (options.bbox.x / 1000) * imgW : options.bbox.x;
  const rawY = isNorm ? (options.bbox.y / 1000) * imgH : options.bbox.y;
  const rawW = isNorm ? (options.bbox.width / 1000) * imgW : options.bbox.width;
  const rawH = isNorm ? (options.bbox.height / 1000) * imgH : options.bbox.height;

  const x = Math.max(0, Math.min(imgW - 1, Math.floor(rawX)));
  const y = Math.max(0, Math.min(imgH - 1, Math.floor(rawY)));
  const w = Math.max(1, Math.min(imgW - x, Math.round(rawW)));
  const h = Math.max(1, Math.min(imgH - y, Math.round(rawH)));

  image.crop({ x, y, w, h });
  const pngBuffer = await image.getBuffer(JimpMime.png);

  const assetId = makeId("ast");
  const safeLabel = options.label ? `-${sanitizeSegment(options.label, "crop")}` : "";
  const filename = `${assetId}${safeLabel}.png`;
  const storagePath = path.join(db.assetsDir, filename);
  mkdirSync(db.assetsDir, { recursive: true });
  writeFileSync(storagePath, pngBuffer);

  const asset = db.addAsset({
    id: assetId,
    filename,
    mimeType: "image/png",
    width: w,
    height: h,
    storagePath,
  });

  if (db.getSettings().autoSyncMarkdown) {
    mirror.copyAssetToVault(asset);
  }
  return asset;
}

export async function importImageAsset(
  db: MistakeDatabase,
  mirror: MarkdownMirror,
  options: { sourcePath?: string; base64Data?: string; mimeType?: string; label?: string }
): Promise<Asset> {
  let buffer: Buffer;
  let ext = ".png";
  let mimeType = options.mimeType || "image/png";

  if (options.sourcePath) {
    const src = expandHomeDir(options.sourcePath);
    if (!existsSync(src)) {
      throw new Error(`Source image not found: ${src}`);
    }
    buffer = readFileSync(src);
    const lower = path.extname(src).toLowerCase();
    if (lower === ".jpg" || lower === ".jpeg") {
      ext = ".jpg";
      mimeType = "image/jpeg";
    } else if (lower === ".webp") {
      ext = ".webp";
      mimeType = "image/webp";
    } else {
      ext = ".png";
      mimeType = "image/png";
    }
  } else if (options.base64Data) {
    const cleaned = options.base64Data.replace(/^data:[^;]+;base64,/, "");
    buffer = Buffer.from(cleaned, "base64");
    if (mimeType.includes("jpeg") || mimeType.includes("jpg")) ext = ".jpg";
    else if (mimeType.includes("webp")) ext = ".webp";
  } else {
    throw new Error("Either sourcePath or base64Data is required");
  }

  let width = 0;
  let height = 0;
  try {
    const parsed = await Jimp.read(buffer);
    width = parsed.bitmap.width;
    height = parsed.bitmap.height;
  } catch {
    // Keep dimensions 0 if format (e.g. webp) isn't decoded by jimp
  }

  const assetId = makeId("ast");
  const safeLabel = options.label ? `-${sanitizeSegment(options.label, "img")}` : "";
  const filename = `${assetId}${safeLabel}${ext}`;
  const storagePath = path.join(db.assetsDir, filename);
  mkdirSync(db.assetsDir, { recursive: true });
  writeFileSync(storagePath, buffer);

  const asset = db.addAsset({
    id: assetId,
    filename,
    mimeType,
    width,
    height,
    storagePath,
  });

  if (db.getSettings().autoSyncMarkdown) {
    mirror.copyAssetToVault(asset);
  }
  return asset;
}

export function readAssetAsDataUri(asset: Asset): string {
  if (!existsSync(asset.storagePath)) {
    throw new Error(`Asset file missing on disk: ${asset.storagePath}`);
  }
  const bytes = readFileSync(asset.storagePath);
  return `data:${asset.mimeType};base64,${bytes.toString("base64")}`;
}

function hasPdftoppm(): boolean {
  try {
    execFileSync("pdftoppm", ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export interface ExtractedPdfResult {
  pdfPath: string;
  pageCount: number;
  extractedPageCount: number;
  pdftoppmAvailable: boolean;
  stagingDir: string | null;
  pages: Array<{
    pageNumber: number;
    text: string;
    imagePath: string | null;
  }>;
  note: string;
}

export async function extractPdfPages(
  db: MistakeDatabase,
  options: { pdfPath: string; maxPages?: number; dpi?: number }
): Promise<ExtractedPdfResult> {
  const resolved = expandHomeDir(options.pdfPath);
  if (!existsSync(resolved)) {
    throw new Error(`PDF file not found: ${resolved}`);
  }

  const rawBytes = readFileSync(resolved);
  const pdfDoc = await PDFDocument.load(rawBytes, { ignoreEncryption: true });
  const pageCount = pdfDoc.getPageCount();
  const limit = Math.max(1, Math.min(pageCount, options.maxPages ?? 20));
  const dpi = Math.max(72, Math.min(300, options.dpi ?? 150));

  // Extract per-page text with pdfjs-dist legacy build
  const pageTexts = new Map<number, string>();
  try {
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(rawBytes),
      useSystemFonts: true,
      disableFontFace: true,
    });
    const doc = await loadingTask.promise;
    const n = Math.min(doc.numPages, limit);
    for (let p = 1; p <= n; p += 1) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const text = tc.items
        .map((item) => ("str" in item ? item.str : ""))
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      pageTexts.set(p, text);
    }
    if (typeof (doc as unknown as { destroy?: () => Promise<void> }).destroy === "function") {
      await (doc as unknown as { destroy: () => Promise<void> }).destroy();
    } else if (typeof loadingTask.destroy === "function") {
      await loadingTask.destroy();
    }
  } catch (err) {
    console.error("[media] pdfjs text extraction fallback:", err instanceof Error ? err.message : err);
  }

  const pdftoppmAvailable = hasPdftoppm();
  let stagingDir: string | null = null;
  const pageImageMap = new Map<number, string>();

  if (pdftoppmAvailable) {
    const batchKey = `${sanitizeSegment(path.basename(resolved, ".pdf"), "pdf")}-${makeId("stg")}`;
    stagingDir = path.join(db.stagingDir, batchKey);
    mkdirSync(stagingDir, { recursive: true });
    try {
      execFileSync(
        "pdftoppm",
        [
          "-png",
          "-r",
          String(dpi),
          "-f",
          "1",
          "-l",
          String(limit),
          resolved,
          path.join(stagingDir, "page"),
        ],
        { stdio: "ignore" }
      );
      const files = readdirSync(stagingDir)
        .filter((f) => f.endsWith(".png"))
        .sort();
      files.forEach((f, idx) => {
        const match = f.match(/page-(\d+)\.png$/);
        const pageNum = match ? Number.parseInt(match[1], 10) : idx + 1;
        pageImageMap.set(pageNum, path.join(stagingDir!, f));
      });
    } catch (err) {
      console.error("[media] pdftoppm failed:", err instanceof Error ? err.message : err);
    }
  }

  const pages: ExtractedPdfResult["pages"] = [];
  for (let p = 1; p <= limit; p += 1) {
    pages.push({
      pageNumber: p,
      text: pageTexts.get(p) ?? "",
      imagePath: pageImageMap.get(p) ?? null,
    });
  }

  const note = pdftoppmAvailable
    ? `已提取 ${limit}/${pageCount} 页文本，并渲染 PNG 页面到 ${stagingDir}。请查看页面图片，对含图题目调用 crop_question_image（支持 0-1000 归一化坐标），再用 create_pending_batch 推送到待确认队列。`
    : `已提取 ${limit}/${pageCount} 页文本（未检测到系统工具 pdftoppm，未自动渲染整页 PNG）。若为文字版 PDF 可直接拆题并调用 create_pending_batch；若为扫描版/含图试卷，请让用户直接发送页面截图后用 crop_question_image 裁切。`;

  return {
    pdfPath: resolved,
    pageCount,
    extractedPageCount: limit,
    pdftoppmAvailable,
    stagingDir,
    pages,
    note,
  };
}
