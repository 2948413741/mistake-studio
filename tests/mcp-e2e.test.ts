import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const SERVER_BUNDLE = path.resolve(process.cwd(), "dist/server/index.mjs");

describe("MCP stdio E2E integration", () => {
  let tmpDir: string;
  let client: Client;
  let transport: StdioClientTransport;

  beforeAll(async () => {
    expect(existsSync(SERVER_BUNDLE)).toBe(true);
    tmpDir = mkdtempSync(path.join(os.tmpdir(), "ms-mcp-e2e-"));
    transport = new StdioClientTransport({
      command: "node",
      args: [SERVER_BUNDLE],
      env: {
        ...process.env,
        MISTAKE_STUDIO_DATA_DIR: path.join(tmpDir, "data"),
      },
    });
    client = new Client({ name: "e2e-tester", version: "1.0.0" });
    await client.connect(transport);
  });

  afterAll(async () => {
    await client.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("exposes aux_pane entrypoint, app-only visibility metadata, and offline bundled ui:// resource", async () => {
    const toolsRes = await client.listTools();
    const byName = new Map(toolsRes.tools.map((t) => [t.name, t]));

    const boardTool = byName.get("open_mistake_board");
    expect(boardTool).toBeDefined();
    const boardMeta = boardTool?._meta as Record<string, any>;
    expect(boardMeta?.ui?.resourceUri).toBe("ui://mistake-studio/board.html");
    expect(boardMeta?.["com.google.antigravity/ui"]?.entrypoints?.[0]?.type).toBe("aux_pane");

    for (const appOnlyName of ["ui_get_board_state", "ui_get_asset_data", "ui_submit_objective_answers"]) {
      const tool = byName.get(appOnlyName);
      expect(tool, `missing ${appOnlyName}`).toBeDefined();
      const vis = (tool?._meta as Record<string, any>)?.ui?.visibility;
      expect(vis).toEqual(["app"]);
    }

    const res = await client.readResource({ uri: "ui://mistake-studio/board.html" });
    const item = res.contents[0] as { mimeType?: string; text?: string; _meta?: any };
    expect(item.mimeType).toBe("text/html;profile=mcp-app");
    expect(item.text).toBeTruthy();
    expect(item.text!.length).toBeLessThan(5 * 1024 * 1024);
    expect(item.text!).not.toContain("https://cdn.");
    expect(item._meta?.ui?.csp?.connectDomains).toEqual([]);
    expect(item._meta?.ui?.csp?.resourceDomains).toEqual([]);
  });

  it("runs complete end-to-end mistake, batch, report, practice, grading, and export flow", async () => {
    const vaultDir = path.join(tmpDir, "vault");
    await client.callTool({
      name: "update_settings",
      arguments: { markdownVaultDir: vaultDir, autoSyncMarkdown: true },
    });

    // 1. Add mistake
    const addRes = await client.callTool({
      name: "add_mistake",
      arguments: {
        title: "欧姆定律串并联",
        subject: "物理",
        tags: ["电路分析"],
        errorCauses: ["概念不清"],
        questionMd: "两个 $6\\Omega$ 电阻并联，总电阻是多少？",
        studentAnswerMd: "$12\\Omega$",
        correctAnswerMd: "$3\\Omega$",
        analysisMd: "并联公式 $\\frac{1}{R}=\\frac{1}{R_1}+\\frac{1}{R_2}$。",
      },
    });
    const mId = (addRes.structuredContent as any).mistake.id as string;
    expect(mId).toBeTruthy();

    // 2. Open board refreshes KPI
    const openRes = await client.callTool({
      name: "open_mistake_board",
      arguments: { tab: "mistakes", focusMistakeId: mId },
    });
    expect((openRes.structuredContent as any).kpi.totalMistakes).toBe(1);

    // 3. Pending batch -> confirm
    const batRes = await client.callTool({
      name: "create_pending_batch",
      arguments: {
        title: "物理月考试卷",
        items: [
          {
            title: "动能定理应用",
            subject: "物理",
            tags: ["动能定理"],
            errorCauses: ["思路卡壳"],
            questionMd: "求物体到达底端的速度。",
            selected: true,
          },
        ],
      },
    });
    const batchId = (batRes.structuredContent as any).batch.id as string;
    const confirmRes = await client.callTool({
      name: "confirm_pending_batch",
      arguments: { batchId },
    });
    expect((confirmRes.structuredContent as any).createdCount).toBe(1);

    // 4. Stats
    const statsRes = await client.callTool({
      name: "get_learning_stats",
      arguments: { days: 7 },
    });
    expect((statsRes.structuredContent as any).kpi.totalMistakes).toBe(2);

    // 5. Report -> export
    const rptRes = await client.callTool({
      name: "save_report",
      arguments: {
        title: "物理周报",
        reportType: "weekly",
        days: 7,
        summaryMd: "电路分析需重点强化。",
        weakPoints: [{ topic: "电路分析", subject: "物理", mistakeCount: 1, mistakeIds: [mId] }],
        recommendationsMd: "重做串并联变式题。",
      },
    });
    const reportId = (rptRes.structuredContent as any).report.id as string;
    const expRptRes = await client.callTool({
      name: "export_report",
      arguments: { reportId },
    });
    expect(existsSync((expRptRes.structuredContent as any).htmlPath)).toBe(true);

    // 6. Practice set -> objective auto-grade -> agent subjective grade -> paper export
    const prcRes = await client.callTool({
      name: "create_practice_set",
      arguments: {
        title: "电路变式卷",
        targetTopic: "电路分析",
        subject: "物理",
        sourceMistakeIds: [mId],
        questions: [
          {
            type: "single_choice",
            promptMd: "两个 $10\\Omega$ 并联阻值为？",
            options: [
              { key: "A", text: "$5\\Omega$" },
              { key: "B", text: "$20\\Omega$" },
            ],
            correctAnswer: "A",
            sourceMistakeId: mId,
            maxScore: 5,
          },
          {
            type: "subjective",
            promptMd: "简述串并联总电阻变化规律。",
            rubricMd: "串联越串越大，并联越并越小。",
            sourceMistakeId: mId,
            maxScore: 10,
          },
        ],
      },
    });
    const practiceSet = (prcRes.structuredContent as any).practiceSet;
    const qObjId = practiceSet.questions[0].id as string;
    const qSubId = practiceSet.questions[1].id as string;

    const autoRes = await client.callTool({
      name: "ui_submit_objective_answers",
      arguments: {
        practiceSetId: practiceSet.id,
        answers: { [qObjId]: "A", [qSubId]: "串联相加变大，并联倒数相加变小。" },
      },
    });
    expect((autoRes.structuredContent as any).gradedObjectiveCount).toBe(1);
    expect((autoRes.structuredContent as any).pendingSubjectiveCount).toBe(1);

    const subRes = await client.callTool({
      name: "grade_subjective_answers",
      arguments: {
        practiceSetId: practiceSet.id,
        grades: [
          {
            questionId: qSubId,
            score: 10,
            isCorrect: true,
            aiFeedbackMd: "结论完全正确！",
          },
        ],
      },
    });
    expect((subRes.structuredContent as any).practiceSet.status).toBe("graded");
    expect((subRes.structuredContent as any).practiceSet.totalScore).toBe(15);

    const expPaperRes = await client.callTool({
      name: "export_practice_paper",
      arguments: { practiceSetId: practiceSet.id },
    });
    expect(existsSync((expPaperRes.structuredContent as any).htmlPath)).toBe(true);
    expect(existsSync((expPaperRes.structuredContent as any).mdPath)).toBe(true);

    // Check mirrored vault README
    const syncRes = await client.callTool({
      name: "sync_markdown_vault",
      arguments: { includeCompendium: true },
    });
    expect((syncRes.structuredContent as any).mistakeCount).toBe(2);
    expect(existsSync((syncRes.structuredContent as any).indexPath)).toBe(true);
  });
});
