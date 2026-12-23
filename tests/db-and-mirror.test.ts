import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MistakeDatabase } from "../src/server/db.js";
import { MarkdownMirror } from "../src/server/markdown-mirror.js";

describe("MistakeDatabase & MarkdownMirror", () => {
  let tmpDir: string;
  let dataDir: string;
  let vaultDir: string;
  let db: MistakeDatabase;
  let mirror: MarkdownMirror;

  beforeEach(async () => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), "ms-db-test-"));
    dataDir = path.join(tmpDir, "data");
    vaultDir = path.join(tmpDir, "vault");
    db = await MistakeDatabase.open(dataDir);
    db.updateSettings({ markdownVaultDir: vaultDir, autoSyncMarkdown: true });
    mirror = new MarkdownMirror(db);
  });

  afterEach(() => {
    db.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("performs CRUD, filtering, weak-point ranking, and trend analytics", () => {
    const m1 = db.addMistake({
      title: "二次函数含参单调性",
      subject: "数学",
      tags: ["二次函数", "分类讨论"],
      errorCauses: ["思路卡壳", "审题失误"],
      mastery: "unmastered",
      questionMd: "已知 $f(x)=x^2-2ax+1$ 在 $[0,2]$ 单调递增，求 $a$ 的范围。",
      correctAnswerMd: "$a \\le 0$",
      analysisMd: "对称轴 $x=a$ 须在区间左侧。",
      keyTakeaway: "开口向上，递增看对称轴在左。",
    });
    const m2 = db.addMistake({
      title: "二次函数值域最值",
      subject: "数学",
      tags: ["二次函数"],
      errorCauses: ["计算粗心"],
      mastery: "learning",
      questionMd: "求 $y=-x^2+4x+1$ 在 $[0,3]$ 的最小值。",
    });
    const m3 = db.addMistake({
      title: "二分查找边界",
      subject: "计算机",
      tags: ["二分查找"],
      errorCauses: ["概念不清"],
      mastery: "mastered",
      questionMd: "```ts\nwhile (l <= r) {}\n```",
    });

    expect(db.listMistakes().length).toBe(3);
    expect(db.listMistakes({ subject: "数学" }).length).toBe(2);
    expect(db.listMistakes({ errorCause: "审题失误" }).map((m) => m.id)).toEqual([m1.id]);
    expect(db.listMistakes({ tag: "二次函数" }).length).toBe(2);
    expect(db.listMistakes({ query: "对称轴" }).map((m) => m.id)).toEqual([m1.id]);
    expect(db.listMistakes({ mastery: "mastered" }).map((m) => m.id)).toEqual([m3.id]);

    const stats = db.getLearningStats(7);
    expect(stats.kpi.totalMistakes).toBe(3);
    expect(stats.kpi.unmasteredCount).toBe(1);
    expect(stats.kpi.learningCount).toBe(1);
    expect(stats.kpi.masteredCount).toBe(1);
    expect(stats.kpi.masteryRate).toBe(33);
    expect(stats.trends.length).toBe(7);
    expect(stats.weakPoints[0].topic).toBe("二次函数");
    expect(stats.weakPoints[0].mistakeCount).toBe(2);
    expect(stats.weakPoints[0].mistakeIds).toContain(m1.id);
    expect(stats.weakPoints[0].mistakeIds).toContain(m2.id);

    // Custom subject auto-persists in settings
    expect(db.getSettings().subjects).toContain("数学");
  });

  it("mirrors mistakes to Obsidian Markdown with frontmatter, moves on subject change, cleans on delete, and exports compendium", () => {
    const assetPath = path.join(db.assetsDir, "ast_demo.png");
    writeFileSync(assetPath, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const asset = db.addAsset({
      id: "ast_demo",
      filename: "ast_demo.png",
      mimeType: "image/png",
      width: 100,
      height: 80,
      storagePath: assetPath,
    });

    const m = db.addMistake({
      title: "牛顿第二定律斜面",
      subject: "物理",
      tags: ["牛顿定律", "受力分析"],
      errorCauses: ["概念不清"],
      mastery: "unmastered",
      questionMd: "物体沿光滑斜面下滑求加速度。",
      assetIds: [asset.id],
    });

    const mdPath = mirror.syncMistake(m)!;
    expect(existsSync(mdPath)).toBe(true);
    const mdContent = readFileSync(mdPath, "utf-8");
    expect(mdContent).toContain("---");
    expect(mdContent).toContain(`id: "${m.id}"`);
    expect(mdContent).toContain("![ast_demo.png](../../assets/ast_demo.png)");
    expect(existsSync(path.join(vaultDir, "assets", "ast_demo.png"))).toBe(true);

    // Move subject: old file should be removed, new file created
    const moved = db.updateMistake({ id: m.id, subject: "工程力学" })!;
    const newPath = mirror.syncMistake(moved)!;
    expect(newPath).not.toBe(mdPath);
    expect(existsSync(mdPath)).toBe(false);
    expect(existsSync(newPath)).toBe(true);

    // Full vault sync creates README and compendium
    const syncRes = mirror.syncFullVault(true);
    expect(syncRes.mistakeCount).toBe(1);
    expect(existsSync(syncRes.indexPath)).toBe(true);
    expect(syncRes.compendiumPath && existsSync(syncRes.compendiumPath)).toBe(true);

    // Delete cleans up mirror
    db.deleteMistake(m.id);
    const removed = mirror.removeMistake(m.id);
    expect(removed).toBe(1);
    expect(existsSync(newPath)).toBe(false);
  });
});
