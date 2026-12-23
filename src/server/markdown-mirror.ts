import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import path from "node:path";
import type { MistakeDatabase } from "./db.js";
import { MASTERY_LABELS, type Asset, type Mistake } from "./types.js";
import { atomicWriteFile, sanitizeSegment, yamlQuote } from "./utils.js";

function findExistingMistakeFiles(mistakesRoot: string, mistakeId: string): string[] {
  if (!existsSync(mistakesRoot)) return [];
  const matches: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      const st = statSync(full);
      if (st.isDirectory()) {
        walk(full);
      } else if (entry.startsWith(`${mistakeId}-`) && entry.endsWith(".md")) {
        matches.push(full);
      }
    }
  };
  walk(mistakesRoot);
  return matches;
}

export class MarkdownMirror {
  constructor(private readonly db: MistakeDatabase) {}

  private vaultDir(): string {
    return this.db.getSettings().markdownVaultDir;
  }

  public copyAssetToVault(asset: Asset, targetVaultDir?: string): string | null {
    const vault = targetVaultDir ?? this.vaultDir();
    if (!existsSync(asset.storagePath)) return null;
    const assetsDir = path.join(vault, "assets");
    mkdirSync(assetsDir, { recursive: true });
    const dest = path.join(assetsDir, asset.filename);
    copyFileSync(asset.storagePath, dest);
    return dest;
  }

  private renderMistakeMarkdown(mistake: Mistake, assets: Asset[]): string {
    const frontmatterLines = [
      "---",
      `id: ${yamlQuote(mistake.id)}`,
      `title: ${yamlQuote(mistake.title)}`,
      `subject: ${yamlQuote(mistake.subject)}`,
      `tags: [${mistake.tags.map((t) => yamlQuote(t)).join(", ")}]`,
      `error_causes: [${mistake.errorCauses.map((c) => yamlQuote(c)).join(", ")}]`,
      `mastery: ${yamlQuote(mistake.mastery)}`,
      `mastery_label: ${yamlQuote(MASTERY_LABELS[mistake.mastery])}`,
      `source: ${yamlQuote(mistake.source)}`,
      `practice_count: ${mistake.practiceCount}`,
      `correct_streak: ${mistake.correctStreak}`,
      `created_at: ${yamlQuote(mistake.createdAt)}`,
      `updated_at: ${yamlQuote(mistake.updatedAt)}`,
      "---",
    ];

    const assetBlock =
      assets.length > 0
        ? [
            "## 原图附件",
            "",
            ...assets.map((a) => `![${a.filename}](../../assets/${a.filename})`),
            "",
          ].join("\n")
        : "";

    const sections = [
      frontmatterLines.join("\n"),
      "",
      `# ${mistake.title}`,
      "",
      `- **学科**：${mistake.subject}`,
      `- **掌握度**：${MASTERY_LABELS[mistake.mastery]}`,
      `- **错因**：${mistake.errorCauses.length ? mistake.errorCauses.join("、") : "未标注"}`,
      `- **知识点**：${mistake.tags.length ? mistake.tags.join("、") : "未标注"}`,
      mistake.source ? `- **来源**：${mistake.source}` : "",
      "",
      "## 题目",
      "",
      mistake.questionMd.trim(),
      "",
      assetBlock,
      mistake.studentAnswerMd.trim()
        ? `## 我的作答\n\n${mistake.studentAnswerMd.trim()}\n`
        : "",
      mistake.correctAnswerMd.trim()
        ? `## 正确答案\n\n${mistake.correctAnswerMd.trim()}\n`
        : "",
      mistake.analysisMd.trim()
        ? `## 深度解析\n\n${mistake.analysisMd.trim()}\n`
        : "",
      mistake.keyTakeaway.trim()
        ? `## 避坑要点 / 举一反三\n\n> ${mistake.keyTakeaway.trim().replace(/\n/g, "\n> ")}\n`
        : "",
    ].filter((line) => line !== "");

    return `${sections.join("\n")}\n`;
  }

  public syncMistake(mistake: Mistake, force = false): string | null {
    const settings = this.db.getSettings();
    if (!force && !settings.autoSyncMarkdown) return null;

    const vault = settings.markdownVaultDir;
    const mistakesRoot = path.join(vault, "mistakes");
    const safeSubject = sanitizeSegment(mistake.subject, "general");
    const safeSlug = sanitizeSegment(mistake.title, "mistake");
    const targetDir = path.join(mistakesRoot, safeSubject);
    const targetPath = path.join(targetDir, `${mistake.id}-${safeSlug}.md`);

    // Remove previous mirrored file(s) if subject or title changed
    for (const oldPath of findExistingMistakeFiles(mistakesRoot, mistake.id)) {
      if (path.resolve(oldPath) !== path.resolve(targetPath)) {
        rmSync(oldPath, { force: true });
      }
    }

    const assets: Asset[] = [];
    for (const assetId of mistake.assetIds) {
      const asset = this.db.getAssetById(assetId);
      if (asset) {
        this.copyAssetToVault(asset, vault);
        assets.push(asset);
      }
    }

    atomicWriteFile(targetPath, this.renderMistakeMarkdown(mistake, assets));
    return targetPath;
  }

  public removeMistake(mistakeId: string): number {
    const mistakesRoot = path.join(this.vaultDir(), "mistakes");
    const existing = findExistingMistakeFiles(mistakesRoot, mistakeId);
    for (const filePath of existing) {
      rmSync(filePath, { force: true });
    }
    return existing.length;
  }

  public syncFullVault(includeCompendium = true): {
    vaultDir: string;
    mistakeCount: number;
    assetCount: number;
    indexPath: string;
    compendiumPath: string | null;
  } {
    const vault = this.vaultDir();
    const mistakesRoot = path.join(vault, "mistakes");
    mkdirSync(mistakesRoot, { recursive: true });
    mkdirSync(path.join(vault, "assets"), { recursive: true });

    const mistakes = this.db.listMistakes();
    const seenAssets = new Set<string>();
    const activeFiles = new Set<string>();

    for (const mistake of mistakes) {
      const written = this.syncMistake(mistake, true);
      if (written) activeFiles.add(path.resolve(written));
      for (const aid of mistake.assetIds) {
        seenAssets.add(aid);
      }
    }

    // Also copy orphan assets that exist in DB
    for (const asset of this.db.listAssets()) {
      this.copyAssetToVault(asset, vault);
      seenAssets.add(asset.id);
    }

    // Prune stale mistake markdown files no longer in DB
    const pruneDir = (dir: string) => {
      if (!existsSync(dir)) return;
      for (const entry of readdirSync(dir)) {
        const full = path.join(dir, entry);
        if (statSync(full).isDirectory()) {
          pruneDir(full);
        } else if (entry.endsWith(".md") && !activeFiles.has(path.resolve(full))) {
          rmSync(full, { force: true });
        }
      }
    };
    pruneDir(mistakesRoot);

    // Build vault README index
    const grouped = new Map<string, Mistake[]>();
    for (const m of mistakes) {
      const arr = grouped.get(m.subject) ?? [];
      arr.push(m);
      grouped.set(m.subject, arr);
    }

    const indexLines: string[] = [
      "# MistakeBook 错题本镜像",
      "",
      `> 由 **Mistake Studio** 自动同步 · 共 **${mistakes.length}** 道错题 · 最近同步：${new Date().toISOString()}`,
      "",
      "兼容 Obsidian：每道错题均为独立 Markdown 文件（含 YAML Frontmatter 与相对路径原图引用）。",
      "",
    ];

    for (const [subject, items] of grouped.entries()) {
      const safeSub = sanitizeSegment(subject, "general");
      indexLines.push(`## ${subject} (${items.length})`);
      indexLines.push("");
      for (const item of items) {
        const safeSlug = sanitizeSegment(item.title, "mistake");
        const rel = `./mistakes/${safeSub}/${item.id}-${safeSlug}.md`;
        const tags = item.tags.length ? ` · #${item.tags.join(" #")}` : "";
        indexLines.push(`- [${item.title}](${rel}) — ${MASTERY_LABELS[item.mastery]}${tags}`);
      }
      indexLines.push("");
    }

    const indexPath = path.join(vault, "README.md");
    atomicWriteFile(indexPath, indexLines.join("\n"));

    let compendiumPath: string | null = null;
    if (includeCompendium) {
      const dateStr = new Date().toISOString().slice(0, 10);
      compendiumPath = path.join(vault, "exports", `compendium-${dateStr}.md`);
      const parts: string[] = [
        `# 错题汇总册 (${dateStr})`,
        "",
        `共收录 **${mistakes.length}** 道错题。`,
        "",
      ];
      for (const m of mistakes) {
        const assets = m.assetIds
          .map((aid) => this.db.getAssetById(aid))
          .filter((a): a is Asset => a !== null);
        parts.push("---", "");
        parts.push(`## [${m.subject}] ${m.title}`);
        parts.push(
          `**掌握度**：${MASTERY_LABELS[m.mastery]} | **错因**：${m.errorCauses.join("、") || "未标注"} | **标签**：${m.tags.join("、") || "未标注"}`,
          ""
        );
        parts.push("### 题目", "", m.questionMd.trim(), "");
        if (assets.length > 0) {
          parts.push(...assets.map((a) => `![${a.filename}](../assets/${a.filename})`), "");
        }
        if (m.studentAnswerMd.trim()) {
          parts.push("### 我的作答", "", m.studentAnswerMd.trim(), "");
        }
        if (m.correctAnswerMd.trim()) {
          parts.push("### 正确答案", "", m.correctAnswerMd.trim(), "");
        }
        if (m.analysisMd.trim()) {
          parts.push("### 解析", "", m.analysisMd.trim(), "");
        }
        if (m.keyTakeaway.trim()) {
          parts.push(`> **要点**：${m.keyTakeaway.trim()}`, "");
        }
      }
      atomicWriteFile(compendiumPath, parts.join("\n"));
    }

    return {
      vaultDir: vault,
      mistakeCount: mistakes.length,
      assetCount: seenAssets.size,
      indexPath,
      compendiumPath,
    };
  }
}
