import path from "node:path";
import type { PracticeQuestion, PracticeSet, Report, ReportType } from "./types.js";
import { atomicWriteFile, escapeHtml, sanitizeSegment } from "./utils.js";

const REPORT_TYPE_LABELS: Record<ReportType, string> = {
  weekly: "周度复盘报告",
  monthly: "月度诊断报告",
  subject: "单学科专题报告",
  exam_sprint: "考前冲刺报告",
  custom: "自定义诊断报告",
};

const QUESTION_TYPE_LABELS: Record<PracticeQuestion["type"], string> = {
  single_choice: "单选题",
  multi_choice: "多选题",
  true_false: "判断题",
  fill_blank: "填空题",
  subjective: "解答题",
  code: "编程题",
};

function renderSimpleMarkdownToHtml(md: string): string {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let inCode = false;
  let codeLines: string[] = [];
  let inList = false;

  const inline = (text: string): string => {
    let s = escapeHtml(text);
    s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/\*([^*]+)\*/g, "<em>$1</em>");
    return s;
  };

  for (const line of lines) {
    if (line.trim().startsWith("```")) {
      if (inList) {
        out.push("</ul>");
        inList = false;
      }
      if (!inCode) {
        inCode = true;
        codeLines = [];
      } else {
        inCode = false;
        out.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
      }
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed) {
      if (inList) {
        out.push("</ul>");
        inList = false;
      }
      continue;
    }

    if (trimmed.startsWith("### ")) {
      if (inList) {
        out.push("</ul>");
        inList = false;
      }
      out.push(`<h4>${inline(trimmed.slice(4))}</h4>`);
    } else if (trimmed.startsWith("## ")) {
      if (inList) {
        out.push("</ul>");
        inList = false;
      }
      out.push(`<h3>${inline(trimmed.slice(3))}</h3>`);
    } else if (trimmed.startsWith("# ")) {
      if (inList) {
        out.push("</ul>");
        inList = false;
      }
      out.push(`<h2>${inline(trimmed.slice(2))}</h2>`);
    } else if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
      if (!inList) {
        out.push("<ul>");
        inList = true;
      }
      out.push(`<li>${inline(trimmed.slice(2))}</li>`);
    } else if (trimmed.startsWith("> ")) {
      if (inList) {
        out.push("</ul>");
        inList = false;
      }
      out.push(`<blockquote>${inline(trimmed.slice(2))}</blockquote>`);
    } else {
      if (inList) {
        out.push("</ul>");
        inList = false;
      }
      out.push(`<p>${inline(trimmed)}</p>`);
    }
  }
  if (inList) out.push("</ul>");
  if (inCode) out.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
  return out.join("\n");
}

function buildMasterySvgBar(stats: Report["statsSnapshot"]): string {
  const total = Math.max(1, stats.totalMistakes);
  const segs = [
    { label: "未掌握", count: stats.unmasteredCount, color: "#ef4444" },
    { label: "初步理解", count: stats.learningCount, color: "#f59e0b" },
    { label: "需巩固", count: stats.consolidatingCount, color: "#3b82f6" },
    { label: "已掌握", count: stats.masteredCount, color: "#10b981" },
  ];
  let x = 0;
  const width = 560;
  const rects = segs
    .filter((s) => s.count > 0)
    .map((s) => {
      const w = (s.count / total) * width;
      const r = `<rect x="${x.toFixed(1)}" y="0" width="${w.toFixed(1)}" height="18" fill="${s.color}" />`;
      x += w;
      return r;
    })
    .join("");
  const legend = segs
    .map(
      (s) =>
        `<span class="legend-item"><i style="background:${s.color}"></i>${s.label} ${s.count}</span>`
    )
    .join("");
  return `
    <svg viewBox="0 0 ${width} 18" width="100%" height="18" role="img" aria-label="掌握度分布" style="border-radius:9px;overflow:hidden;background:#e5e7eb">
      ${rects}
    </svg>
    <div class="legend">${legend}</div>
  `;
}

export function exportReportFiles(
  report: Report,
  vaultDir: string
): { mdPath: string; htmlPath: string } {
  const dateStr = report.createdAt.slice(0, 10);
  const baseName = `${dateStr}-${sanitizeSegment(report.title, "report")}-${report.id.slice(-4)}`;
  const dir = path.join(vaultDir, "reports");
  const mdPath = path.join(dir, `${baseName}.md`);
  const htmlPath = path.join(dir, `${baseName}.html`);

  const mdLines = [
    `# ${report.title}`,
    "",
    `- **类型**：${REPORT_TYPE_LABELS[report.reportType]}`,
    `- **统计范围**：${report.dateRange}`,
    report.subjectFilter ? `- **学科筛选**：${report.subjectFilter}` : "- **学科筛选**：全部学科",
    `- **生成时间**：${report.createdAt}`,
    "",
    "## 学情快照",
    "",
    `| 总错题数 | 未掌握 | 初步理解 | 需巩固 | 已掌握 | 掌握率 | 累计练习 |`,
    `| :---: | :---: | :---: | :---: | :---: | :---: | :---: |`,
    `| ${report.statsSnapshot.totalMistakes} | ${report.statsSnapshot.unmasteredCount} | ${report.statsSnapshot.learningCount} | ${report.statsSnapshot.consolidatingCount} | ${report.statsSnapshot.masteredCount} | ${report.statsSnapshot.masteryRate}% | ${report.statsSnapshot.totalPractices} |`,
    "",
    "## 综合诊断",
    "",
    report.summaryMd.trim(),
    "",
    "## 核心薄弱知识点",
    "",
    ...(report.weakPoints.length
      ? report.weakPoints.map(
          (w, i) =>
            `${i + 1}. **${w.topic}**（${w.subject} · ${w.mistakeCount} 题）${w.reason ? `：${w.reason}` : ""}`
        )
      : ["- 暂无明显薄弱知识点"]),
    "",
    "## 复习与提分建议",
    "",
    report.recommendationsMd.trim(),
    "",
  ];
  atomicWriteFile(mdPath, mdLines.join("\n"));

  const weakHtml = report.weakPoints.length
    ? report.weakPoints
        .map(
          (w) => `
      <div class="weak-card">
        <div class="weak-head">
          <strong>${escapeHtml(w.topic)}</strong>
          <span class="badge">${escapeHtml(w.subject)} · ${w.mistakeCount} 题</span>
        </div>
        ${w.reason ? `<p class="muted">${escapeHtml(w.reason)}</p>` : ""}
      </div>`
        )
        .join("\n")
    : `<p class="muted">暂无明显薄弱知识点</p>`;

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(report.title)}</title>
  <style>
    :root { --fg: #111827; --muted: #6b7280; --border: #e5e7eb; --accent: #2563eb; --bg: #f8fafc; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; color: var(--fg); background: var(--bg); line-height: 1.65; }
    .page { max-width: 820px; margin: 28px auto; background: #fff; border: 1px solid var(--border); border-radius: 14px; padding: 36px 40px; }
    header { border-bottom: 2px solid var(--accent); padding-bottom: 16px; margin-bottom: 24px; }
    .kicker { color: var(--accent); font-weight: 600; font-size: 13px; letter-spacing: 0.04em; }
    h1 { margin: 6px 0 8px; font-size: 26px; }
    .meta { color: var(--muted); font-size: 13px; display: flex; gap: 16px; flex-wrap: wrap; }
    .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin: 20px 0; }
    .kpi { border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px; background: #f9fafb; }
    .kpi-val { font-size: 24px; font-weight: 700; color: var(--fg); }
    .kpi-label { font-size: 12px; color: var(--muted); }
    .legend { display: flex; gap: 14px; flex-wrap: wrap; margin-top: 8px; font-size: 12px; color: var(--muted); }
    .legend-item i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 5px; vertical-align: middle; }
    section { margin-top: 26px; }
    section > h2 { font-size: 18px; border-left: 4px solid var(--accent); padding-left: 10px; margin-bottom: 12px; }
    .weak-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; }
    .weak-card { border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px; }
    .weak-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .badge { font-size: 12px; background: #eff6ff; color: var(--accent); border-radius: 999px; padding: 2px 9px; white-space: nowrap; }
    .muted { color: var(--muted); font-size: 13px; margin: 6px 0 0; }
    pre { background: #111827; color: #f9fafb; padding: 12px 14px; border-radius: 8px; overflow-x: auto; font-size: 13px; }
    code { background: #f3f4f6; padding: 1px 5px; border-radius: 4px; font-size: 0.92em; }
    pre code { background: transparent; padding: 0; }
    blockquote { margin: 12px 0; padding: 10px 14px; border-left: 3px solid var(--accent); background: #f8fafc; color: #374151; }
    footer { margin-top: 32px; padding-top: 14px; border-top: 1px solid var(--border); color: var(--muted); font-size: 12px; text-align: center; }
    @media print {
      body { background: #fff; }
      .page { margin: 0; border: none; border-radius: 0; padding: 16px 20px; max-width: none; }
      .weak-card { break-inside: avoid; }
    }
  </style>
</head>
<body>
  <main class="page">
    <header>
      <div class="kicker">Mistake Studio · ${escapeHtml(REPORT_TYPE_LABELS[report.reportType])}</div>
      <h1>${escapeHtml(report.title)}</h1>
      <div class="meta">
        <span>统计范围：${escapeHtml(report.dateRange)}</span>
        <span>学科：${escapeHtml(report.subjectFilter ?? "全部学科")}</span>
        <span>生成时间：${escapeHtml(report.createdAt.slice(0, 19).replace("T", " "))}</span>
      </div>
    </header>

    <section>
      <h2>学情快照</h2>
      <div class="kpi-grid">
        <div class="kpi"><div class="kpi-val">${report.statsSnapshot.totalMistakes}</div><div class="kpi-label">总错题数</div></div>
        <div class="kpi"><div class="kpi-val">${report.statsSnapshot.unmasteredCount + report.statsSnapshot.learningCount}</div><div class="kpi-label">待攻克</div></div>
        <div class="kpi"><div class="kpi-val">${report.statsSnapshot.masteryRate}%</div><div class="kpi-label">掌握率</div></div>
        <div class="kpi"><div class="kpi-val">${report.statsSnapshot.totalPractices}</div><div class="kpi-label">累计练习</div></div>
      </div>
      ${buildMasterySvgBar(report.statsSnapshot)}
    </section>

    <section>
      <h2>综合诊断</h2>
      ${renderSimpleMarkdownToHtml(report.summaryMd)}
    </section>

    <section>
      <h2>核心薄弱知识点</h2>
      <div class="weak-grid">${weakHtml}</div>
    </section>

    <section>
      <h2>复习与提分建议</h2>
      ${renderSimpleMarkdownToHtml(report.recommendationsMd)}
    </section>

    <footer>由 Mistake Studio 生成 · 可使用浏览器“打印 → 另存为 PDF”保存</footer>
  </main>
</body>
</html>`;

  atomicWriteFile(htmlPath, html);
  return { mdPath, htmlPath };
}

export function exportPracticePaperFiles(
  practiceSet: PracticeSet,
  vaultDir: string
): { mdPath: string; htmlPath: string } {
  const dateStr = practiceSet.createdAt.slice(0, 10);
  const baseName = `${dateStr}-${sanitizeSegment(practiceSet.title, "paper")}-${practiceSet.id.slice(-4)}`;
  const dir = path.join(vaultDir, "papers");
  const mdPath = path.join(dir, `${baseName}.md`);
  const htmlPath = path.join(dir, `${baseName}.html`);

  // Markdown with clearly separated Question Sheet and Answer Key
  const mdLines: string[] = [
    `# ${practiceSet.title}（练习卷）`,
    "",
    `- **学科**：${practiceSet.subject}`,
    `- **专题**：${practiceSet.targetTopic || "综合巩固"}`,
    `- **题量**：${practiceSet.questions.length} 题 · **满分**：${practiceSet.maxTotalScore} 分`,
    `- **姓名**：________  **日期**：________  **得分**：________`,
    "",
    "---",
    "",
    "## 第一部分：题目页",
    "",
  ];

  for (const q of practiceSet.questions) {
    mdLines.push(
      `### 第 ${q.index} 题（${QUESTION_TYPE_LABELS[q.type]}，${q.maxScore} 分）`,
      "",
      q.promptMd.trim(),
      ""
    );
    if (q.options && q.options.length > 0) {
      for (const opt of q.options) {
        mdLines.push(`- **${opt.key}.** ${opt.text}`);
      }
      mdLines.push("");
    }
    if (q.type === "fill_blank") {
      mdLines.push("答：____________________", "");
    } else if (q.type === "true_false") {
      mdLines.push("判断：（  ）对   （  ）错", "");
    } else if (q.type === "subjective" || q.type === "code") {
      mdLines.push("作答区：", "", "", "", "");
    }
  }

  mdLines.push(
    '<div style="page-break-before: always;"></div>',
    "",
    "---",
    "",
    "## 第二部分：参考答案与解析",
    ""
  );

  for (const q of practiceSet.questions) {
    mdLines.push(`### 第 ${q.index} 题参考答案（${QUESTION_TYPE_LABELS[q.type]}）`, "");
    if (q.correctAnswer) {
      mdLines.push(`- **参考答案**：${q.correctAnswer}`);
    }
    if (q.acceptedAnswers && q.acceptedAnswers.length > 0) {
      mdLines.push(`- **可接受答案**：${q.acceptedAnswers.join(" / ")}`);
    }
    if (q.rubricMd.trim()) {
      mdLines.push(`- **评分要点**：${q.rubricMd.trim()}`);
    }
    if (q.explanationMd.trim()) {
      mdLines.push("", q.explanationMd.trim());
    }
    mdLines.push("");
  }
  atomicWriteFile(mdPath, mdLines.join("\n"));

  // Printable HTML with explicit page-break separation
  const questionsHtml = practiceSet.questions
    .map((q) => {
      const optionsHtml =
        q.options && q.options.length > 0
          ? `<ul class="options">${q.options
              .map((o) => `<li><strong>${escapeHtml(o.key)}.</strong> ${escapeHtml(o.text)}</li>`)
              .join("")}</ul>`
          : "";
      let answerBox = "";
      if (q.type === "fill_blank") {
        answerBox = `<div class="blank-line">答：____________________________</div>`;
      } else if (q.type === "true_false") {
        answerBox = `<div class="blank-line">判断：(&nbsp;&nbsp;) 正确 &nbsp;&nbsp;&nbsp; (&nbsp;&nbsp;) 错误</div>`;
      } else if (q.type === "subjective" || q.type === "code") {
        answerBox = `<div class="answer-box">作答区</div>`;
      } else {
        answerBox = `<div class="blank-line">答案：(&nbsp;&nbsp;&nbsp;&nbsp;)</div>`;
      }
      return `
        <article class="q-item">
          <div class="q-head">
            <span class="q-num">第 ${q.index} 题</span>
            <span class="q-tag">${QUESTION_TYPE_LABELS[q.type]} · ${q.maxScore} 分</span>
          </div>
          <div class="q-prompt">${renderSimpleMarkdownToHtml(q.promptMd)}</div>
          ${optionsHtml}
          ${answerBox}
        </article>
      `;
    })
    .join("\n");

  const answersHtml = practiceSet.questions
    .map(
      (q) => `
      <article class="a-item">
        <div class="q-head">
          <span class="q-num">第 ${q.index} 题</span>
          <span class="q-tag">${QUESTION_TYPE_LABELS[q.type]} · ${q.maxScore} 分</span>
        </div>
        ${q.correctAnswer ? `<p><strong>参考答案：</strong>${escapeHtml(q.correctAnswer)}</p>` : ""}
        ${q.rubricMd.trim() ? `<p><strong>评分要点：</strong>${escapeHtml(q.rubricMd.trim())}</p>` : ""}
        ${q.explanationMd.trim() ? `<div class="exp">${renderSimpleMarkdownToHtml(q.explanationMd)}</div>` : ""}
      </article>
    `
    )
    .join("\n");

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(practiceSet.title)} - 可打印练习卷</title>
  <style>
    :root { --fg: #111827; --muted: #6b7280; --border: #d1d5db; --accent: #1d4ed8; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; color: var(--fg); background: #f3f4f6; line-height: 1.65; }
    .sheet { max-width: 820px; margin: 24px auto; background: #fff; border: 1px solid var(--border); border-radius: 12px; padding: 34px 40px; }
    .sheet-header { border-bottom: 2px solid #111827; padding-bottom: 14px; margin-bottom: 22px; text-align: center; }
    .sheet-header h1 { margin: 0 0 8px; font-size: 24px; }
    .sheet-meta { color: var(--muted); font-size: 13px; margin-bottom: 10px; }
    .student-line { font-size: 14px; display: flex; justify-content: center; gap: 28px; }
    .q-item, .a-item { margin-bottom: 20px; padding-bottom: 14px; border-bottom: 1px dashed #e5e7eb; break-inside: avoid; }
    .q-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; }
    .q-num { font-weight: 700; font-size: 15px; }
    .q-tag { font-size: 12px; color: var(--accent); background: #eff6ff; padding: 2px 8px; border-radius: 999px; }
    .options { list-style: none; padding-left: 8px; margin: 8px 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px 16px; }
    .blank-line { margin-top: 8px; font-size: 14px; color: #374151; }
    .answer-box { margin-top: 10px; height: 140px; border: 1px solid var(--border); border-radius: 6px; padding: 8px 12px; color: #9ca3af; font-size: 12px; }
    .exp { margin-top: 6px; padding: 10px 14px; background: #f8fafc; border-left: 3px solid var(--accent); border-radius: 4px; }
    pre { background: #111827; color: #f9fafb; padding: 10px 12px; border-radius: 6px; overflow-x: auto; font-size: 12.5px; }
    code { background: #f3f4f6; padding: 1px 4px; border-radius: 4px; font-size: 0.92em; }
    pre code { background: transparent; padding: 0; }
    .answer-section { page-break-before: always; break-before: page; }
    @media print {
      body { background: #fff; }
      .sheet { margin: 0; border: none; border-radius: 0; padding: 18px 22px; max-width: none; }
      .answer-section { page-break-before: always; break-before: page; }
    }
  </style>
</head>
<body>
  <section class="sheet question-section">
    <div class="sheet-header">
      <h1>${escapeHtml(practiceSet.title)}</h1>
      <div class="sheet-meta">${escapeHtml(practiceSet.subject)} · ${escapeHtml(practiceSet.targetTopic || "综合巩固")} · 共 ${practiceSet.questions.length} 题 · 满分 ${practiceSet.maxTotalScore} 分</div>
      <div class="student-line"><span>姓名：__________</span><span>日期：__________</span><span>得分：__________</span></div>
    </div>
    ${questionsHtml}
  </section>

  <section class="sheet answer-section">
    <div class="sheet-header">
      <h1>${escapeHtml(practiceSet.title)} — 参考答案与解析</h1>
      <div class="sheet-meta">题解分离打印页 · 共 ${practiceSet.questions.length} 题</div>
    </div>
    ${answersHtml}
  </section>
</body>
</html>`;

  atomicWriteFile(htmlPath, html);
  return { mdPath, htmlPath };
}
