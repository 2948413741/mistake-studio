---
name: mistake-batch
description: 批量解析整份试卷 PDF 或多张试卷图片，自动裁切含图题目配图，先推送到侧边栏待确认队列供用户核对微调后批量入库。
---

# /mistake-batch — 整卷 PDF / 图片集批量拆题入库

1. **提取页面内容**
   - PDF 输入：调用 `extract_pdf_pages({ pdfPath, maxPages })` 获取页数、逐页文本及（如有 `pdftoppm`）渲染好的 PNG 页面路径。
   - 多张图片输入：逐张识别题目并记录错题/批改叉号题号。
2. **筛查错题并裁切配图**
   - 若用户指定题号，只处理指定题目；否则优先筛选有红叉/订正痕迹的错题，或向用户确认范围。
   - 对所有含图的题目调用 `crop_question_image`（`normalized: true`，0–1000 坐标）裁切配图，收集每题的 `assetIds`。
   - 若环境未安装 `pdftoppm` 且 PDF 为纯扫描无文本层，友好提示用户直接发送需要录入的页面截图。
3. **推送待确认队列（不要跳过确认！）**
   - 调用 `create_pending_batch` 将拆出的全部题目（含初步解析、标签、错因和 `assetIds`）写入待确认批次。
   - 调用 `open_mistake_board({ tab: "mistakes", pendingBatchId: "<batchId>", notice: "整卷拆题完成，请核对后批量入库" })`。
4. **简短汇报**
   - 列出已拆出的题号/标题摘要，提醒用户在右侧看板核对微调后点击「确认批量入库」。
