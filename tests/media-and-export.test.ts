import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Jimp } from "jimp";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MistakeDatabase } from "../src/server/db.js";
import { exportPracticePaperFiles, exportReportFiles } from "../src/server/exporters.js";
import { MarkdownMirror } from "../src/server/markdown-mirror.js";
import { cropQuestionImage, extractPdfPages } from "../src/server/media.js";

describe("Media cropping, PDF extraction, and printable exporters", () => {
  let tmpDir: string;
  let db: MistakeDatabase;
  let mirror: MarkdownMirror;
  let vaultDir: string;

  beforeEach(async () => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), "ms-media-test-"));
    vaultDir = path.join(tmpDir, "vault");
    db = await MistakeDatabase.open(path.join(tmpDir, "data"));
    db.updateSettings({ markdownVaultDir: vaultDir, autoSyncMarkdown: true });
    mirror = new MarkdownMirror(db);
  });

  afterEach(() => {
    db.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("crops PNG regions using normalized 0-1000 bounding boxes and mirrors asset", async () => {
    const srcImg = new Jimp({ width: 400, height: 200, color: 0xffffffff });
    const srcPath = path.join(tmpDir, "page.png");
    await srcImg.write(srcPath as `${string}.${string}`);

    const asset = await cropQuestionImage(db, mirror, {
      sourcePath: srcPath,
      bbox: { x: 250, y: 100, width: 500, height: 500 },
      normalized: true,
      label: "fig1",
    });

    expect(asset.width).toBe(200);
    expect(asset.height).toBe(100);
    expect(existsSync(asset.storagePath)).toBe(true);
    expect(existsSync(path.join(vaultDir, "assets", asset.filename))).toBe(true);
  });

  it("extracts text and metadata from a generated PDF via pdf-lib & pdfjs-dist", async () => {
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const page1 = pdfDoc.addPage([400, 600]);
    page1.drawText("Problem 1: Solve x + 2 = 5", { x: 40, y: 520, size: 14, font });
    const page2 = pdfDoc.addPage([400, 600]);
    page2.drawText("Problem 2: Derivative of x^2", { x: 40, y: 520, size: 14, font });
    const pdfPath = path.join(tmpDir, "exam.pdf");
    writeFileSync(pdfPath, await pdfDoc.save());

    const res = await extractPdfPages(db, { pdfPath, maxPages: 5 });
    expect(res.pageCount).toBe(2);
    expect(res.extractedPageCount).toBe(2);
    expect(res.pages[0].text).toContain("Problem 1");
    expect(res.pages[1].text).toContain("Derivative");
  });

  it("exports standalone HTML/MD diagnostic report and separated-answer practice paper", () => {
    const report = db.saveReport({
      title: "本周学情诊断周报",
      reportType: "weekly",
      summaryMd: "本周重点暴露了**函数单调性**问题。",
      weakPoints: [{ topic: "函数单调性", subject: "数学", mistakeCount: 3, mistakeIds: ["m1"] }],
      recommendationsMd: "- 每天练习 2 道含参分类讨论题",
    });

    const reportFiles = exportReportFiles(report, vaultDir);
    expect(existsSync(reportFiles.htmlPath)).toBe(true);
    expect(existsSync(reportFiles.mdPath)).toBe(true);
    const rHtml = readFileSync(reportFiles.htmlPath, "utf-8");
    expect(rHtml).toContain("本周学情诊断周报");
    expect(rHtml).toContain("<svg");
    expect(rHtml).not.toContain("https://cdn.");

    const set = db.createPracticeSet({
      title: "函数变式巩固卷",
      targetTopic: "函数单调性",
      subject: "数学",
      questions: [
        {
          type: "single_choice",
          promptMd: "以下哪个函数在 R 上单调递增？",
          options: [
            { key: "A", text: "y = x" },
            { key: "B", text: "y = -x" },
          ],
          correctAnswer: "A",
          explanationMd: "一次项系数大于 0。",
        },
        {
          type: "subjective",
          promptMd: "证明 $f(x)=x^3$ 在 $\\mathbb{R}$ 上单调递增。",
          rubricMd: "任取 $x_1 < x_2$ 作差因式分解。",
          explanationMd: "$x_1^3-x_2^3=(x_1-x_2)(x_1^2+x_1x_2+x_2^2)<0$。",
        },
      ],
    });

    const paperFiles = exportPracticePaperFiles(set, vaultDir);
    expect(existsSync(paperFiles.htmlPath)).toBe(true);
    expect(existsSync(paperFiles.mdPath)).toBe(true);
    const pHtml = readFileSync(paperFiles.htmlPath, "utf-8");
    expect(pHtml).toContain("page-break-before: always");
    expect(pHtml).toContain("参考答案与解析");
    const pMd = readFileSync(paperFiles.mdPath, "utf-8");
    expect(pMd).toContain("第一部分：题目页");
    expect(pMd).toContain("第二部分：参考答案与解析");
  });
});
