---
name: mistake-report
description: 基于 SQLite 真实错题与练习记录生成周报、月报、单学科专题或考前冲刺诊断报告，保存并推送到侧边栏诊断报告区。
---

# /mistake-report — 学情诊断报告生成与导出

1. **收集真实数据**
   - 调用 `get_learning_stats`（周报 `days=7`、月报 `days=30`、专题/冲刺按学科或全量 `days=90`）。
   - 调用 `list_mistakes` 读取关键错题的标题、错因、标签和掌握度。
2. **撰写高质量诊断**
   - `summaryMd`：整体进度变化、高频错因归因、掌握率亮点与风险点。
   - `weakPoints`：提炼 3–8 个核心薄弱知识点，**务必准确填写每个薄弱点真实的 `mistakeCount` 和 `mistakeIds`**，以便用户在报告中点击标签一键出专项变式卷。
   - `recommendationsMd`：给出可执行、分优先级的复习计划（先攻克哪些题、用什么方法练、预期达到什么掌握度）。
3. **保存与同步看板**
   - 调用 `save_report` 保存报告。
   - 如果用户同时要求导出 PDF/HTML/Markdown，继续调用 `export_report({ reportId })` 并告知输出路径。
   - 调用 `open_mistake_board({ tab: "reports", reportId: "<reportId>", notice: "新诊断报告已生成" })`。
