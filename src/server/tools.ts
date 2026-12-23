import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { MistakeDatabase } from "./db.js";
import { exportPracticePaperFiles, exportReportFiles } from "./exporters.js";
import {
  applyPracticeResultToMastery,
  gradeObjectiveQuestion,
  isObjectiveType,
} from "./grading.js";
import type { MarkdownMirror } from "./markdown-mirror.js";
import {
  cropQuestionImage,
  extractPdfPages,
  importImageAsset,
  readAssetAsDataUri,
} from "./media.js";
import {
  MASTERY_LABELS,
  MasteryLevelSchema,
  QuestionTypeSchema,
  ReportTypeSchema,
  TutorModeSchema,
  type BoardNavigationIntent,
  type Mistake,
  type PendingItem,
  type PracticeQuestion,
} from "./types.js";

export const BOARD_RESOURCE_URI = "ui://mistake-studio/board.html";

function findBoardHtmlPath(): string {
  const beside = fileURLToPath(new URL("../ui/board.html", import.meta.url));
  if (existsSync(beside)) return beside;
  const cwdCandidate = path.resolve(process.cwd(), "dist/ui/board.html");
  if (existsSync(cwdCandidate)) return cwdCandidate;
  throw new Error(`UI bundle not found (checked ${beside}, ${cwdCandidate})`);
}

function textResult(text: string, structuredContent?: Record<string, unknown>) {
  return {
    content: [{ type: "text" as const, text }],
    ...(structuredContent ? { structuredContent } : {}),
  };
}

function errorResult(message: string) {
  return {
    isError: true,
    content: [{ type: "text" as const, text: `错误：${message}` }],
  };
}

function stripPreviewText(md: string, maxLen = 140): string {
  if (!md) return "";
  const plain = md
    .replace(/\r\n/g, "\n")
    .replace(/```[\s\S]*?```/g, " [代码] ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\$\$([\s\S]+?)\$\$/g, " $1 ")
    .replace(/\\\[([\s\S]+?)\\\]/g, " $1 ")
    .replace(/\\\(([\s\S]+?)\\\)/g, " $1 ")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^\s*#{1,6}\s+/gm, "")
    .replace(/^\s*>\s*/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\|?[\s:-]+\|[\s|:-]*$/gm, " ")
    .replace(/\|/g, " ")
    .replace(/(\*\*|__|\*|_|~~)/g, "")
    .replace(/\$/g, "")
    .replace(/\\([a-zA-Z]+|[()[\]{}])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > maxLen ? `${plain.slice(0, maxLen).trim()}…` : plain;
}

function summarizeMistake(m: Mistake) {
  return {
    id: m.id,
    title: m.title,
    subject: m.subject,
    tags: m.tags,
    errorCauses: m.errorCauses,
    mastery: m.mastery,
    masteryLabel: MASTERY_LABELS[m.mastery],
    source: m.source,
    assetIds: m.assetIds,
    assetCount: m.assetIds.length,
    practiceCount: m.practiceCount,
    correctStreak: m.correctStreak,
    questionPreview: stripPreviewText(m.questionMd, 140),
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
  };
}

function confirmBatchInternal(
  db: MistakeDatabase,
  mirror: MarkdownMirror,
  batchId: string,
  itemIds?: string[]
) {
  const batch = db.getPendingBatchById(batchId);
  if (!batch) {
    throw new Error(`未找到待确认批次：${batchId}`);
  }
  const allowSet = itemIds && itemIds.length > 0 ? new Set(itemIds) : null;
  const chosen = batch.items.filter((it) =>
    allowSet ? allowSet.has(it.id) : it.selected !== false
  );
  if (chosen.length === 0) {
    throw new Error("当前批次没有选中任何待入库题目");
  }

  const created: Mistake[] = [];
  for (const item of chosen) {
    const m = db.addMistake({
      title: item.title,
      subject: item.subject,
      tags: item.tags,
      errorCauses: item.errorCauses,
      mastery: item.mastery,
      questionMd: item.questionMd,
      studentAnswerMd: item.studentAnswerMd,
      correctAnswerMd: item.correctAnswerMd,
      analysisMd: item.analysisMd,
      keyTakeaway: item.keyTakeaway,
      source: item.source || batch.sourceFile,
      assetIds: item.assetIds,
    });
    mirror.syncMistake(m);
    created.push(m);
  }
  db.setPendingBatchStatus(batchId, "confirmed");
  return { batchId, created };
}

function buildBoardSnapshot(db: MistakeDatabase) {
  const mistakes = db.listMistakes();
  const pendingBatches = db.listPendingBatches("pending");
  const stats = db.getLearningStats(30);
  const reports = db.listReports();
  const practiceSets = db.listPracticeSets();
  const settings = db.getSettings();

  return {
    revision: Date.now(),
    settings,
    mistakes: mistakes.map((m) => ({
      ...summarizeMistake(m),
      questionMd: m.questionMd,
      studentAnswerMd: m.studentAnswerMd,
      correctAnswerMd: m.correctAnswerMd,
      analysisMd: m.analysisMd,
      keyTakeaway: m.keyTakeaway,
    })),
    pendingBatches,
    stats,
    reports,
    practiceSets,
  };
}

export function registerMistakeStudioTools(
  server: McpServer,
  db: MistakeDatabase,
  mirror: MarkdownMirror
): void {
  // Bridge @modelcontextprotocol/sdk v1.x and @modelcontextprotocol/ext-apps v2.x types while keeping strict Zod inference
  const appServer = server as unknown as Parameters<typeof registerAppTool>[0];
  const resourceServer = server as unknown as Parameters<typeof registerAppResource>[0];

  function addAppTool<S extends z.ZodType>(
    name: string,
    config: {
      title?: string;
      description?: string;
      inputSchema: S;
      _meta: {
        ui: { resourceUri: string; visibility?: Array<"app" | "model"> };
        [key: string]: unknown;
      };
    },
    handler: (args: z.infer<S>) => Promise<ReturnType<typeof textResult> | ReturnType<typeof errorResult>>
  ) {
    registerAppTool(
      appServer,
      name,
      config as unknown as Parameters<typeof registerAppTool>[2],
      handler as unknown as Parameters<typeof registerAppTool>[3]
    );
  }

  // -------------------- UI Resource --------------------
  registerAppResource(
    resourceServer,
    "Mistake Studio Side-Panel Board",
    BOARD_RESOURCE_URI,
    {
      description: "交互式多学科错题看板（错题库、学情统计、诊断报告、在线刷题）",
      _meta: {
        ui: {
          csp: {
            connectDomains: [],
            resourceDomains: [],
          },
        },
      },
    } as Parameters<typeof registerAppResource>[3],
    async () => {
      const htmlPath = findBoardHtmlPath();
      const html = readFileSync(htmlPath, "utf-8");
      return {
        contents: [
          {
            uri: BOARD_RESOURCE_URI,
            mimeType: RESOURCE_MIME_TYPE,
            text: html,
            _meta: {
              ui: {
                csp: {
                  connectDomains: [],
                  resourceDomains: [],
                },
              },
            },
          },
        ],
      };
    }
  );

  // -------------------- Primary Side-Panel Entrypoint --------------------
  addAppTool(
    "open_mistake_board",
    {
      title: "打开错题看板",
      description:
        "打开或实时刷新右侧 Mistake Studio 错题看板。每次入库错题、推送待确认批次、生成报告、创建练习卷或批改主观题后都应调用此工具同步侧边栏视图。",
      inputSchema: z.object({
        tab: z.enum(["mistakes", "analytics", "reports", "practice"]).optional(),
        focusMistakeId: z.string().optional(),
        pendingBatchId: z.string().optional(),
        reportId: z.string().optional(),
        practiceSetId: z.string().optional(),
        subjectFilter: z.string().optional(),
        notice: z.string().optional(),
      }),
      _meta: {
        ui: {
          resourceUri: BOARD_RESOURCE_URI,
        },
        "com.google.antigravity/ui": {
          entrypoints: [{ type: "aux_pane", title: "错题看板" }],
        },
      },
    },
    async (args) => {
      const stats = db.getLearningStats(30);
      const pendingCount = db.listPendingBatches("pending").length;
      const intent: BoardNavigationIntent = {
        tab: args.tab,
        focusMistakeId: args.focusMistakeId,
        pendingBatchId: args.pendingBatchId,
        reportId: args.reportId,
        practiceSetId: args.practiceSetId,
        subjectFilter: args.subjectFilter,
        notice: args.notice,
      };
      const summary = [
        `错题看板已就绪（共 ${stats.kpi.totalMistakes} 道错题，待攻克 ${stats.kpi.unmasteredCount + stats.kpi.learningCount} 道，掌握率 ${stats.kpi.masteryRate}%，待确认批次 ${pendingCount} 个）。`,
        args.notice ? `提示：${args.notice}` : "",
      ]
        .filter(Boolean)
        .join(" ");

      return textResult(summary, {
        revision: Date.now(),
        intent,
        kpi: stats.kpi,
        pendingBatchCount: pendingCount,
      });
    }
  );

  // -------------------- Model-Visible Tools --------------------
  server.registerTool(
    "add_mistake",
    {
      title: "录入错题",
      description: "新增一道错题到 SQLite 主库，并自动镜像生成 Obsidian 兼容的 Markdown 笔记。",
      inputSchema: z.object({
        title: z.string().min(1).describe("简明标题，例如：二次函数含参单调性讨论"),
        subject: z.string().min(1).describe("学科名称，如 数学 / 物理 / 计算机"),
        tags: z.array(z.string()).default([]).describe("知识点标签列表"),
        errorCauses: z.array(z.string()).default([]).describe("错因标签，如 概念不清 / 审题失误 / 计算粗心 / 思路卡壳 / 记忆遗忘 / 方法不熟"),
        mastery: MasteryLevelSchema.default("unmastered"),
        questionMd: z.string().min(1).describe("题干（支持 Markdown / LaTeX / 代码块）"),
        studentAnswerMd: z.string().default("").describe("学生原错误作答或思路"),
        correctAnswerMd: z.string().default("").describe("正确答案"),
        analysisMd: z.string().default("").describe("结构化深度解析"),
        keyTakeaway: z.string().default("").describe("避坑要点与举一反三规律"),
        source: z.string().default("").describe("题目来源，如 2026 期中试卷第 12 题"),
        assetIds: z.array(z.string()).default([]).describe("通过 crop_question_image 或 import_image_asset 获取的图片附件 ID"),
      }),
    },
    async (args) => {
      try {
        const mistake = db.addMistake(args);
        const mdPath = mirror.syncMistake(mistake);
        return textResult(
          `已录入错题「${mistake.title}」（ID: ${mistake.id}，学科：${mistake.subject}，掌握度：${MASTERY_LABELS[mistake.mastery]}）${mdPath ? `，已同步镜像至 ${mdPath}` : ""}。`,
          { mistake: summarizeMistake(mistake), mdPath }
        );
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  server.registerTool(
    "update_mistake",
    {
      title: "更新错题",
      description: "更新已有错题的内容、标签、错因或掌握度，并同步更新 Markdown 镜像。",
      inputSchema: z.object({
        id: z.string().min(1),
        title: z.string().optional(),
        subject: z.string().optional(),
        tags: z.array(z.string()).optional(),
        errorCauses: z.array(z.string()).optional(),
        mastery: MasteryLevelSchema.optional(),
        questionMd: z.string().optional(),
        studentAnswerMd: z.string().optional(),
        correctAnswerMd: z.string().optional(),
        analysisMd: z.string().optional(),
        keyTakeaway: z.string().optional(),
        source: z.string().optional(),
        assetIds: z.array(z.string()).optional(),
      }),
    },
    async (args) => {
      try {
        const updated = db.updateMistake(args);
        if (!updated) return errorResult(`未找到错题：${args.id}`);
        const mdPath = mirror.syncMistake(updated);
        return textResult(
          `已更新错题「${updated.title}」（ID: ${updated.id}，掌握度：${MASTERY_LABELS[updated.mastery]}）。`,
          { mistake: summarizeMistake(updated), mdPath }
        );
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  server.registerTool(
    "list_mistakes",
    {
      title: "筛选错题列表",
      description: "按学科、知识点标签、错因、掌握度或关键词查询错题库。",
      inputSchema: z.object({
        subject: z.string().optional(),
        tag: z.string().optional(),
        errorCause: z.string().optional(),
        mastery: MasteryLevelSchema.optional(),
        query: z.string().optional(),
        ids: z.array(z.string()).optional(),
        limit: z.number().int().positive().max(200).optional(),
      }),
    },
    async (args) => {
      const list = db.listMistakes(args);
      if (list.length === 0) {
        return textResult("未找到符合条件的错题。", { mistakes: [], count: 0 });
      }
      const lines = list.map(
        (m, i) =>
          `${i + 1}. [${m.subject}] ${m.title} (${m.id}) · ${MASTERY_LABELS[m.mastery]} · 错因:${m.errorCauses.join("/") || "无"} · 标签:${m.tags.join("/") || "无"}`
      );
      return textResult(`共找到 ${list.length} 道错题：\n${lines.join("\n")}`, {
        count: list.length,
        mistakes: list.map(summarizeMistake),
      });
    }
  );

  server.registerTool(
    "get_mistake_detail",
    {
      title: "读取错题详情",
      description: "获取 1 道或多道错题的完整题干、作答、正解、解析和附件元数据。",
      inputSchema: z.object({
        ids: z.array(z.string().min(1)).min(1),
      }),
    },
    async ({ ids }) => {
      const items = db.getMistakesByIds(ids);
      if (items.length === 0) {
        return errorResult(`未找到指定 ID 的错题：${ids.join(", ")}`);
      }
      const text = items
        .map((m) =>
          [
            `### [${m.subject}] ${m.title} (${m.id})`,
            `掌握度：${MASTERY_LABELS[m.mastery]} | 错因：${m.errorCauses.join("、") || "无"} | 标签：${m.tags.join("、") || "无"}`,
            `练习次数：${m.practiceCount} | 连对：${m.correctStreak}`,
            `**题干**：\n${m.questionMd}`,
            m.studentAnswerMd ? `**我的作答**：\n${m.studentAnswerMd}` : "",
            m.correctAnswerMd ? `**正确答案**：\n${m.correctAnswerMd}` : "",
            m.analysisMd ? `**解析**：\n${m.analysisMd}` : "",
            m.keyTakeaway ? `**要点**：${m.keyTakeaway}` : "",
            m.assetIds.length ? `**附件 ID**：${m.assetIds.join(", ")}` : "",
          ]
            .filter(Boolean)
            .join("\n")
        )
        .join("\n\n---\n\n");
      return textResult(text, { mistakes: items });
    }
  );

  server.registerTool(
    "delete_mistake",
    {
      title: "删除错题",
      description: "从 SQLite 主库删除错题，并清理对应的 Markdown 镜像文件。",
      inputSchema: z.object({
        id: z.string().min(1),
      }),
    },
    async ({ id }) => {
      const existing = db.getMistakeById(id);
      if (!existing) return errorResult(`未找到错题：${id}`);
      db.deleteMistake(id);
      const removedFiles = mirror.removeMistake(id);
      return textResult(`已删除错题「${existing.title}」（${id}），清理镜像文件 ${removedFiles} 个。`, {
        deletedId: id,
        removedFiles,
      });
    }
  );

  server.registerTool(
    "import_image_asset",
    {
      title: "导入图片附件",
      description: "将本地图片原封不动导入错题附件库，返回 assetId（不返回 base64 内容）。",
      inputSchema: z.object({
        sourcePath: z.string().min(1).describe("本地图片文件路径"),
        label: z.string().optional(),
      }),
    },
    async ({ sourcePath, label }) => {
      try {
        const asset = await importImageAsset(db, mirror, { sourcePath, label });
        return textResult(
          `已导入图片附件 ${asset.filename}（ID: ${asset.id}，尺寸 ${asset.width}x${asset.height}）。`,
          { asset }
        );
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  server.registerTool(
    "crop_question_image",
    {
      title: "裁切题目配图",
      description:
        "从试卷照片或页面 PNG 中按矩形区域裁切几何图、电路图、图表等附件，保存为 PNG 并返回 assetId。默认使用 0–1000 归一化坐标（x, y, width, height）。",
      inputSchema: z.object({
        sourcePath: z.string().min(1).describe("源图片绝对路径"),
        bbox: z.object({
          x: z.number(),
          y: z.number(),
          width: z.number().positive(),
          height: z.number().positive(),
        }),
        normalized: z.boolean().default(true).describe("true 表示 0-1000 归一化坐标，false 表示像素坐标"),
        label: z.string().optional().describe("附件简短标签，如 q12-fig"),
      }),
    },
    async (args) => {
      try {
        const asset = await cropQuestionImage(db, mirror, args);
        return textResult(
          `已裁切配图并保存为 ${asset.filename}（ID: ${asset.id}，尺寸 ${asset.width}x${asset.height}）。可在 add_mistake 或 create_pending_batch 中填入 assetIds: ["${asset.id}"]。`,
          { asset }
        );
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  server.registerTool(
    "extract_pdf_pages",
    {
      title: "提取试卷 PDF 页面",
      description: "解析 PDF 页数与逐页文本；若系统存在 pdftoppm，同时渲染页面 PNG 到临时目录供识图和 crop_question_image 裁切。",
      inputSchema: z.object({
        pdfPath: z.string().min(1),
        maxPages: z.number().int().positive().max(50).default(20),
        dpi: z.number().int().min(72).max(300).default(150),
      }),
    },
    async (args) => {
      try {
        const res = await extractPdfPages(db, args);
        const pageSummaries = res.pages.map(
          (p) =>
            `第 ${p.pageNumber} 页：文本 ${p.text.length} 字符${p.imagePath ? `，图片 ${p.imagePath}` : ""}`
        );
        return textResult(`${res.note}\n\n${pageSummaries.join("\n")}`, res as unknown as Record<string, unknown>);
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  server.registerTool(
    "create_pending_batch",
    {
      title: "创建待确认拆题批次",
      description: "批量解析试卷 PDF/图片后，将错题暂存到侧边栏的「待确认队列」，供用户核对微调后一键批量入库。",
      inputSchema: z.object({
        title: z.string().min(1),
        sourceFile: z.string().default(""),
        items: z
          .array(
            z.object({
              title: z.string().min(1),
              subject: z.string().min(1),
              tags: z.array(z.string()).default([]),
              errorCauses: z.array(z.string()).default([]),
              mastery: MasteryLevelSchema.default("unmastered"),
              questionMd: z.string().min(1),
              studentAnswerMd: z.string().default(""),
              correctAnswerMd: z.string().default(""),
              analysisMd: z.string().default(""),
              keyTakeaway: z.string().default(""),
              source: z.string().default(""),
              assetIds: z.array(z.string()).default([]),
              selected: z.boolean().default(true),
            })
          )
          .min(1),
      }),
    },
    async (args) => {
      try {
        const batch = db.createPendingBatch(args);
        return textResult(
          `已创建待确认批次「${batch.title}」（ID: ${batch.id}，共 ${batch.items.length} 题）。请调用 open_mistake_board({ tab: "mistakes", pendingBatchId: "${batch.id}" }) 通知用户在侧边栏核对入库。`,
          { batch }
        );
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  server.registerTool(
    "confirm_pending_batch",
    {
      title: "确认待入库批次",
      description: "将待确认队列中的选中题目正式写入 SQLite 错题库并同步 Markdown 镜像。",
      inputSchema: z.object({
        batchId: z.string().min(1),
        itemIds: z.array(z.string()).optional(),
      }),
    },
    async ({ batchId, itemIds }) => {
      try {
        const res = confirmBatchInternal(db, mirror, batchId, itemIds);
        return textResult(
          `批次 ${batchId} 已确认入库 ${res.created.length} 道错题。`,
          {
            batchId,
            createdCount: res.created.length,
            createdIds: res.created.map((m) => m.id),
          }
        );
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  server.registerTool(
    "get_learning_stats",
    {
      title: "获取学情统计",
      description: "查询掌握度分布、错因分布、薄弱知识点排行以及近 N 天录入与练习趋势。",
      inputSchema: z.object({
        days: z.number().int().min(1).max(365).default(30),
        subjectFilter: z.string().optional(),
      }),
    },
    async ({ days, subjectFilter }) => {
      const stats = db.getLearningStats(days, subjectFilter);
      const topWeak = stats.weakPoints
        .slice(0, 5)
        .map((w, i) => `${i + 1}. ${w.topic}（${w.subject}，${w.mistakeCount}题，未掌握${w.unmasteredCount}）`)
        .join("；");
      return textResult(
        `近 ${stats.days} 天学情（${stats.subjectFilter ?? "全部学科"}）：共 ${stats.kpi.totalMistakes} 题，已掌握 ${stats.kpi.masteredCount} 题（${stats.kpi.masteryRate}%），累计练习 ${stats.kpi.totalPractices} 次。薄弱点 Top：${topWeak || "暂无"}。`,
        stats as unknown as Record<string, unknown>
      );
    }
  );

  server.registerTool(
    "save_report",
    {
      title: "保存诊断报告",
      description: "保存生成的学情诊断报告（周报/月报/单学科专题/考前冲刺/自定义）及关联薄弱知识点列表。",
      inputSchema: z.object({
        title: z.string().min(1),
        reportType: ReportTypeSchema,
        subjectFilter: z.string().nullable().optional(),
        dateRange: z.string().optional(),
        days: z.number().int().min(1).max(365).default(30),
        summaryMd: z.string().min(1),
        weakPoints: z
          .array(
            z.object({
              topic: z.string().min(1),
              subject: z.string().min(1),
              mistakeCount: z.number().int().nonnegative(),
              mistakeIds: z.array(z.string()).default([]),
              reason: z.string().optional(),
            })
          )
          .default([]),
        recommendationsMd: z.string().default(""),
      }),
    },
    async (args) => {
      try {
        const report = db.saveReport(args);
        return textResult(
          `已保存诊断报告「${report.title}」（ID: ${report.id}，包含 ${report.weakPoints.length} 个薄弱点）。`,
          { report }
        );
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  server.registerTool(
    "export_report",
    {
      title: "导出诊断报告",
      description: "将指定诊断报告导出为独立美观 HTML（支持浏览器打印转 PDF）与 Markdown 文件。",
      inputSchema: z.object({
        reportId: z.string().min(1),
      }),
    },
    async ({ reportId }) => {
      try {
        const report = db.getReportById(reportId);
        if (!report) return errorResult(`未找到报告：${reportId}`);
        const files = exportReportFiles(report, db.getSettings().markdownVaultDir);
        return textResult(`已导出报告：\n- HTML：${files.htmlPath}\n- Markdown：${files.mdPath}`, files);
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  server.registerTool(
    "create_practice_set",
    {
      title: "创建练习卷/变式测验",
      description: "创建一套可直接在看板在线作答与导出的变式练习卷或错题重做卷（支持单选/多选/判断/填空/解答/编程）。",
      inputSchema: z.object({
        title: z.string().min(1),
        targetTopic: z.string().default(""),
        subject: z.string().default("通用"),
        sourceMistakeIds: z.array(z.string()).default([]),
        questions: z
          .array(
            z.object({
              type: QuestionTypeSchema,
              promptMd: z.string().min(1),
              options: z
                .array(z.object({ key: z.string().min(1), text: z.string() }))
                .optional(),
              correctAnswer: z.string().optional(),
              acceptedAnswers: z.array(z.string()).optional(),
              rubricMd: z.string().default(""),
              explanationMd: z.string().default(""),
              sourceMistakeId: z.string().optional(),
              maxScore: z.number().positive().optional(),
            })
          )
          .min(1),
      }),
    },
    async (args) => {
      try {
        const set = db.createPracticeSet(args);
        return textResult(
          `已创建练习卷「${set.title}」（ID: ${set.id}，共 ${set.questions.length} 题，满分 ${set.maxTotalScore} 分）。请调用 open_mistake_board({ tab: "practice", practiceSetId: "${set.id}" }) 让用户开始在线作答。`,
          { practiceSet: set }
        );
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  server.registerTool(
    "grade_subjective_answers",
    {
      title: "批改主观题与编程题",
      description: "保存 Agent 对解答题/编程题的评分与点评，并自动更新关联错题的掌握度与练习历史。",
      inputSchema: z.object({
        practiceSetId: z.string().min(1),
        grades: z
          .array(
            z.object({
              questionId: z.string().min(1),
              score: z.number().nonnegative(),
              isCorrect: z.boolean(),
              aiFeedbackMd: z.string().min(1),
              newErrorCause: z.string().optional(),
            })
          )
          .min(1),
      }),
    },
    async ({ practiceSetId, grades }) => {
      try {
        const set = db.getPracticeSetById(practiceSetId);
        if (!set) return errorResult(`未找到练习卷：${practiceSetId}`);
        const gradeMap = new Map(grades.map((g) => [g.questionId, g]));
        const masteryChanges: Array<{ mistakeId: string; from: string | null; to: string | null }> = [];

        const updatedQuestions: PracticeQuestion[] = set.questions.map((q) => {
          const g = gradeMap.get(q.id);
          if (!g) return q;
          const clampedScore = Math.max(0, Math.min(q.maxScore, g.score));
          const res = applyPracticeResultToMastery(db, mirror, {
            mistakeId: q.sourceMistakeId ?? null,
            practiceSetId: set.id,
            questionId: q.id,
            isCorrect: g.isCorrect,
            score: clampedScore,
            maxScore: q.maxScore,
            newErrorCause: g.newErrorCause,
          });
          if (q.sourceMistakeId && res.previousMastery !== res.newMastery) {
            masteryChanges.push({
              mistakeId: q.sourceMistakeId,
              from: res.previousMastery,
              to: res.newMastery,
            });
          }
          return {
            ...q,
            score: clampedScore,
            isCorrect: g.isCorrect,
            aiFeedbackMd: g.aiFeedbackMd,
            gradedBy: "agent" as const,
          };
        });

        const allGraded = updatedQuestions.every((q) => q.gradedBy !== null && q.gradedBy !== undefined);
        const updatedSet = db.updatePracticeSet(
          set.id,
          updatedQuestions,
          allGraded ? "graded" : "submitted"
        )!;
        return textResult(
          `已完成 ${grades.length} 道主观题批改，当前总分 ${updatedSet.totalScore}/${updatedSet.maxTotalScore}，更新了 ${masteryChanges.length} 道关联错题的掌握度。`,
          { practiceSet: updatedSet, masteryChanges }
        );
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  server.registerTool(
    "export_practice_paper",
    {
      title: "导出可打印练习卷（题解分离）",
      description: "将练习卷（或指定错题 ID 临时组成的重做卷）导出为题目页与答案解析页分离的 HTML 和 Markdown 文件。",
      inputSchema: z.object({
        practiceSetId: z.string().optional(),
        mistakeIds: z.array(z.string()).optional(),
        title: z.string().optional(),
      }),
    },
    async ({ practiceSetId, mistakeIds, title }) => {
      try {
        let target = practiceSetId ? db.getPracticeSetById(practiceSetId) : null;
        if (!target && mistakeIds && mistakeIds.length > 0) {
          const ms = db.getMistakesByIds(mistakeIds);
          if (ms.length === 0) return errorResult("未找到指定错题用于组卷");
          target = db.createPracticeSet({
            title: title || `错题重做卷（${ms.length} 题）`,
            targetTopic: "错题重做",
            subject: ms[0].subject,
            sourceMistakeIds: ms.map((m) => m.id),
            questions: ms.map((m) => ({
              type: "subjective",
              promptMd: m.questionMd,
              correctAnswer: m.correctAnswerMd,
              explanationMd: m.analysisMd || m.keyTakeaway,
              sourceMistakeId: m.id,
              maxScore: 10,
            })),
          });
        }
        if (!target) {
          return errorResult("请提供有效的 practiceSetId 或 mistakeIds");
        }
        const files = exportPracticePaperFiles(target, db.getSettings().markdownVaultDir);
        return textResult(
          `已导出题解分离练习卷：\n- HTML（含打印分页）：${files.htmlPath}\n- Markdown：${files.mdPath}`,
          { ...files, practiceSetId: target.id }
        );
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  server.registerTool(
    "get_settings",
    {
      title: "读取插件设置",
      description: "查看当前 Markdown 镜像目录、自动同步开关、学科列表、错因预设及默认辅导模式。",
      inputSchema: z.object({}),
    },
    async () => {
      const settings = db.getSettings();
      return textResult(JSON.stringify(settings, null, 2), { settings });
    }
  );

  server.registerTool(
    "update_settings",
    {
      title: "更新插件设置",
      description: "修改 Markdown 镜像目录、自动同步开关、自定义学科/错因预设或默认辅导模式。",
      inputSchema: z.object({
        markdownVaultDir: z.string().optional(),
        autoSyncMarkdown: z.boolean().optional(),
        subjects: z.array(z.string()).optional(),
        errorCausePresets: z.array(z.string()).optional(),
        tutorModeDefault: TutorModeSchema.optional(),
      }),
    },
    async (args) => {
      const settings = db.updateSettings(args);
      return textResult(`已更新设置，Markdown 镜像目录：${settings.markdownVaultDir}。`, {
        settings,
      });
    }
  );

  server.registerTool(
    "sync_markdown_vault",
    {
      title: "全量同步 Markdown 错题本",
      description: "将 SQLite 中所有错题与附件全量同步至 Obsidian 兼容的 Markdown 镜像目录，并生成索引页与错题汇总册。",
      inputSchema: z.object({
        includeCompendium: z.boolean().default(true),
      }),
    },
    async ({ includeCompendium }) => {
      try {
        const res = mirror.syncFullVault(includeCompendium);
        return textResult(
          `已完成全量同步：${res.mistakeCount} 道错题，${res.assetCount} 个附件 → ${res.vaultDir}${res.compendiumPath ? `，汇总册：${res.compendiumPath}` : ""}。`,
          res
        );
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  // -------------------- App-Only Tools (Hidden from Model) --------------------
  const appOnlyMeta = {
    ui: {
      resourceUri: BOARD_RESOURCE_URI,
      visibility: ["app"] as Array<"app" | "model">,
    },
  };

  addAppTool(
    "ui_get_board_state",
    {
      title: "UI 加载看板全量状态",
      description: "供侧边栏看板读取错题、待确认队列、统计、报告、练习卷与设置。",
      inputSchema: z.object({
        days: z.number().int().min(1).max(365).optional(),
        subjectFilter: z.string().optional(),
      }),
      _meta: appOnlyMeta,
    },
    async (args) => {
      const snapshot = buildBoardSnapshot(db);
      if (args.days || args.subjectFilter) {
        snapshot.stats = db.getLearningStats(args.days ?? 30, args.subjectFilter);
      }
      return textResult("ok", snapshot as unknown as Record<string, unknown>);
    }
  );

  addAppTool(
    "ui_get_mistake_detail",
    {
      title: "UI 获取单道错题详情",
      description: "供侧边栏看板加载完整错题内容与附件元数据。",
      inputSchema: z.object({ id: z.string().min(1) }),
      _meta: appOnlyMeta,
    },
    async ({ id }) => {
      const mistake = db.getMistakeById(id);
      if (!mistake) return errorResult(`未找到错题：${id}`);
      const assets = mistake.assetIds
        .map((aid) => db.getAssetById(aid))
        .filter((a) => a !== null);
      return textResult("ok", { mistake, assets });
    }
  );

  addAppTool(
    "ui_get_asset_data",
    {
      title: "UI 获取图片附件 Data URI",
      description: "仅限侧边栏看板调用，安全返回裁切图片附件的 Data URI，避免 base64 进入模型上下文。",
      inputSchema: z.object({ assetId: z.string().min(1) }),
      _meta: appOnlyMeta,
    },
    async ({ assetId }) => {
      try {
        const asset = db.getAssetById(assetId);
        if (!asset) return errorResult(`未找到附件：${assetId}`);
        const dataUri = readAssetAsDataUri(asset);
        return textResult("ok", {
          assetId: asset.id,
          filename: asset.filename,
          width: asset.width,
          height: asset.height,
          dataUri,
        });
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  addAppTool(
    "ui_save_mistake",
    {
      title: "UI 保存错题编辑",
      description: "看板内即时新建或保存错题修改。",
      inputSchema: z.object({
        id: z.string().optional(),
        title: z.string().min(1),
        subject: z.string().min(1),
        tags: z.array(z.string()).default([]),
        errorCauses: z.array(z.string()).default([]),
        mastery: MasteryLevelSchema.default("unmastered"),
        questionMd: z.string().min(1),
        studentAnswerMd: z.string().default(""),
        correctAnswerMd: z.string().default(""),
        analysisMd: z.string().default(""),
        keyTakeaway: z.string().default(""),
        source: z.string().default(""),
        assetIds: z.array(z.string()).default([]),
      }),
      _meta: appOnlyMeta,
    },
    async (args) => {
      try {
        const saved = args.id
          ? db.updateMistake({ ...args, id: args.id })
          : db.addMistake(args);
        if (!saved) return errorResult(`未找到错题：${args.id}`);
        mirror.syncMistake(saved);
        return textResult("ok", { mistake: saved });
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  addAppTool(
    "ui_delete_mistake",
    {
      title: "UI 删除错题",
      description: "看板内删除错题并清理镜像。",
      inputSchema: z.object({ id: z.string().min(1) }),
      _meta: appOnlyMeta,
    },
    async ({ id }) => {
      const ok = db.deleteMistake(id);
      if (!ok) return errorResult(`未找到错题：${id}`);
      mirror.removeMistake(id);
      return textResult("ok", { deletedId: id });
    }
  );

  addAppTool(
    "ui_update_pending_batch",
    {
      title: "UI 更新待确认批次",
      description: "看板内实时持久化待确认批次的修改与勾选状态。",
      inputSchema: z.object({
        batchId: z.string().min(1),
        title: z.string().optional(),
        items: z.array(z.unknown()),
      }),
      _meta: appOnlyMeta,
    },
    async ({ batchId, title, items }) => {
      const updated = db.updatePendingBatchItems(batchId, items as PendingItem[], title);
      if (!updated) return errorResult(`未找到批次：${batchId}`);
      return textResult("ok", { batch: updated });
    }
  );

  addAppTool(
    "ui_confirm_pending_batch",
    {
      title: "UI 确认批量入库",
      description: "将待确认批次选中项批量入库。",
      inputSchema: z.object({
        batchId: z.string().min(1),
        itemIds: z.array(z.string()).optional(),
      }),
      _meta: appOnlyMeta,
    },
    async ({ batchId, itemIds }) => {
      try {
        const res = confirmBatchInternal(db, mirror, batchId, itemIds);
        return textResult("ok", {
          batchId,
          createdCount: res.created.length,
          createdIds: res.created.map((m) => m.id),
        });
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  addAppTool(
    "ui_discard_pending_batch",
    {
      title: "UI 丢弃待确认批次",
      description: "将待确认批次标记为已丢弃。",
      inputSchema: z.object({ batchId: z.string().min(1) }),
      _meta: appOnlyMeta,
    },
    async ({ batchId }) => {
      const updated = db.setPendingBatchStatus(batchId, "discarded");
      if (!updated) return errorResult(`未找到批次：${batchId}`);
      return textResult("ok", { batch: updated });
    }
  );

  addAppTool(
    "ui_save_draft_answer",
    {
      title: "UI 保存练习作答草稿",
      description: "由于 Antigravity 不发送 teardown 事件，实时持久化用户在练习卷中的作答草稿。",
      inputSchema: z.object({
        practiceSetId: z.string().min(1),
        questionId: z.string().min(1),
        userAnswer: z.string(),
      }),
      _meta: appOnlyMeta,
    },
    async ({ practiceSetId, questionId, userAnswer }) => {
      const set = db.getPracticeSetById(practiceSetId);
      if (!set) return errorResult(`未找到练习卷：${practiceSetId}`);
      const nextQuestions = set.questions.map((q) =>
        q.id === questionId ? { ...q, userAnswer } : q
      );
      const updated = db.updatePracticeSet(set.id, nextQuestions, set.status)!;
      return textResult("ok", { practiceSet: updated });
    }
  );

  addAppTool(
    "ui_submit_objective_answers",
    {
      title: "UI 提交客观题即时判分",
      description: "即时判分单选/多选/判断/填空，自动更新关联错题掌握度，并返回待 Agent 批改的主观题列表。",
      inputSchema: z.object({
        practiceSetId: z.string().min(1),
        answers: z.record(z.string(), z.string()).default({}),
      }),
      _meta: appOnlyMeta,
    },
    async ({ practiceSetId, answers }) => {
      const set = db.getPracticeSetById(practiceSetId);
      if (!set) return errorResult(`未找到练习卷：${practiceSetId}`);

      const masteryChanges: Array<{
        mistakeId: string;
        title: string;
        from: string | null;
        to: string | null;
        isCorrect: boolean;
      }> = [];
      const pendingSubjective: PracticeQuestion[] = [];
      let gradedObjectiveCount = 0;

      const updatedQuestions: PracticeQuestion[] = set.questions.map((q) => {
        const userAnswer = answers[q.id] ?? q.userAnswer ?? "";
        if (!isObjectiveType(q.type)) {
          const nextQ = { ...q, userAnswer };
          if (!q.gradedBy) pendingSubjective.push(nextQ);
          return nextQ;
        }

        const wasAutoGraded = q.gradedBy === "auto";
        const result = gradeObjectiveQuestion(q, userAnswer);
        gradedObjectiveCount += 1;

        if (!wasAutoGraded) {
          const masteryRes = applyPracticeResultToMastery(db, mirror, {
            mistakeId: q.sourceMistakeId ?? null,
            practiceSetId: set.id,
            questionId: q.id,
            isCorrect: result.isCorrect,
            score: result.score,
            maxScore: q.maxScore,
          });
          if (q.sourceMistakeId && masteryRes.updatedMistake) {
            masteryChanges.push({
              mistakeId: q.sourceMistakeId,
              title: masteryRes.updatedMistake.title,
              from: masteryRes.previousMastery,
              to: masteryRes.newMastery,
              isCorrect: result.isCorrect,
            });
          }
        }

        return {
          ...q,
          userAnswer,
          isCorrect: result.isCorrect,
          score: result.score,
          gradedBy: "auto" as const,
        };
      });

      const allGraded = updatedQuestions.every((q) => q.gradedBy !== null && q.gradedBy !== undefined);
      const updatedSet = db.updatePracticeSet(
        set.id,
        updatedQuestions,
        allGraded ? "graded" : "submitted"
      )!;

      return textResult("ok", {
        practiceSet: updatedSet,
        gradedObjectiveCount,
        pendingSubjectiveCount: pendingSubjective.length,
        pendingSubjectiveIds: pendingSubjective.map((q) => q.id),
        masteryChanges,
      });
    }
  );

  addAppTool(
    "ui_export_report",
    {
      title: "UI 导出诊断报告",
      description: "看板一键导出独立 HTML 与 Markdown 报告。",
      inputSchema: z.object({ reportId: z.string().min(1) }),
      _meta: appOnlyMeta,
    },
    async ({ reportId }) => {
      try {
        const report = db.getReportById(reportId);
        if (!report) return errorResult(`未找到报告：${reportId}`);
        const files = exportReportFiles(report, db.getSettings().markdownVaultDir);
        return textResult("ok", files);
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  addAppTool(
    "ui_export_paper",
    {
      title: "UI 导出题解分离练习卷",
      description: "看板一键导出可打印练习卷（题目页与答案解析页分离）。",
      inputSchema: z.object({ practiceSetId: z.string().min(1) }),
      _meta: appOnlyMeta,
    },
    async ({ practiceSetId }) => {
      try {
        const set = db.getPracticeSetById(practiceSetId);
        if (!set) return errorResult(`未找到练习卷：${practiceSetId}`);
        const files = exportPracticePaperFiles(set, db.getSettings().markdownVaultDir);
        return textResult("ok", files);
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : String(err));
      }
    }
  );

  addAppTool(
    "ui_update_settings",
    {
      title: "UI 保存设置",
      description: "看板内即时保存插件设置。",
      inputSchema: z.object({
        markdownVaultDir: z.string().optional(),
        autoSyncMarkdown: z.boolean().optional(),
        subjects: z.array(z.string()).optional(),
        errorCausePresets: z.array(z.string()).optional(),
        tutorModeDefault: TutorModeSchema.optional(),
      }),
      _meta: appOnlyMeta,
    },
    async (args) => {
      const settings = db.updateSettings(args);
      return textResult("ok", { settings });
    }
  );

  addAppTool(
    "ui_sync_vault",
    {
      title: "UI 立即全量同步 Markdown",
      description: "看板内触发全量同步并生成汇总册。",
      inputSchema: z.object({ includeCompendium: z.boolean().default(true) }),
      _meta: appOnlyMeta,
    },
    async ({ includeCompendium }) => {
      try {
        const res = mirror.syncFullVault(includeCompendium);
        return textResult("ok", res);
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : String(err));
      }
    }
  );
}
