---
name: mistake-quiz
description: 根据选定错题或薄弱知识点生成多题型变式巩固卷推送到在线刷题区，并负责批改解答/编程等主观题且自动更新掌握度。
---

# /mistake-quiz — 变式出题、在线测验与主观题批改

## 场景 A：生成变式练习卷 / 错题重做卷
1. 调用 `get_mistake_detail` 或 `list_mistakes` 深入分析目标错题的考察内核与典型陷阱。
2. 设计梯度合理（基础巩固 → 同构变式 → 综合迁移）的练习题：
   - **支持 6 种题型**：`single_choice`、`multi_choice`、`true_false`、`fill_blank`、`subjective`、`code`。
   - **每题尽量绑定 `sourceMistakeId`**，以便作答判分后自动升降对应错题的掌握度。
   - 客观题必须填写规范的 `correctAnswer`（如 `"A"`、`"AC"`、`"对"` 或标准填空值及 `acceptedAnswers`）。
   - 主观题/编程题必须填写清晰的 `rubricMd`（分步给分点）和 `explanationMd`。
3. 调用 `create_practice_set` 保存练习卷，随后立即调用 `open_mistake_board({ tab: "practice", practiceSetId: "<setId>", notice: "练习卷已就绪，请在侧边栏作答" })`。
4. 若用户希望打印纸质卷，调用 `export_practice_paper({ practiceSetId })`，生成的 HTML 自动把题目页和答案解析页分页分离。

## 场景 B：批改主观题 / 编程题
1. 对照每题的 `rubricMd` 和学生提交的作答（或对话区发来的草稿照片），逐点给分并写清具体扣分原因与改进示范。
2. 若错处暴露了新的错因（如 `"边界条件漏判"` / `"符号漏变"`），在 `newErrorCause` 中传入。
3. 调用 `grade_subjective_answers` 写入得分、点评与掌握度变更，然后调用 `open_mistake_board({ tab: "practice", practiceSetId: "<setId>", notice: "主观题批改完成" })`。
