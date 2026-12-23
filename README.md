# Mistake Studio

面向 **Google Antigravity** 的多学科错题分析、学情诊断报告与变式刷题原生插件。基于 **Plugin + MCP App (`aux_pane`)** 架构：**右侧是持久化交互看板，左侧直接与 Agent 对话联动**。

## 核心特性

- **零外部运行时依赖**：纯 JS/WASM SQLite (`sql.js`) + 纯 JS 图片裁切 (`jimp`) + 单文件离线打包看板（内置 KaTeX 公式与 highlight.js 代码高亮，无外部 CDN 请求），自动复用 Antigravity 内置 Node.js 运行时。
- **混合双存储（零配置开箱即用）**：
  - SQLite 主库存储于 `${PLUGIN_DATA}/mistakes.db`，检索与统计毫秒级响应。
  - 默认自动镜像同步至 `~/MistakeBook/`（兼容 Obsidian 的独立 Markdown + YAML Frontmatter + `assets/` 配图目录），可在看板右上角「设置」随时修改路径或一键全量导出汇总册。
- **3 种错题录入方式**：
  - 聊天区直接发照片/截图（含图题目自动按 0–1000 归一化坐标裁切保留原图附件）。
  - 粘贴文本 / Markdown / LaTeX 题干。
  - 上传整份试卷 PDF / 图片集，批量拆题后先推送到侧边栏**「待确认队列」**核对微调，再一键批量入库。
- **侧边栏看板 4 大模块**：
  1. **错题库**：多维筛选、多选同步 Agent 上下文、详情页公式/代码/原图缩放预览、4 级掌握度快捷切换、双模式辅导入口。
  2. **学情统计**：KPI 总览、掌握度分段条、错因分布图、薄弱知识点排行（直达错题或一键出专项卷）、近 7/30 天趋势图。
  3. **诊断报告**：周报 / 月报 / 单学科专题 / 考前冲刺报告；**点击报告中任意薄弱知识点标签一键出专项变式卷**；导出独立 HTML（可打印存 PDF）与 Markdown。
  4. **在线刷题**：支持单选/多选/判断/填空/解答/编程 6 种题型；客观题即时判分，主观题一键提交 Agent 批改点评并自动升降关联错题掌握度；支持导出**题解分离可打印试卷**。
- **内置规则与 5 个斜杠技能**：
  - `/mistake-capture` 单题录错与结构化解析
  - `/mistake-batch` 整卷 PDF / 图片集批量拆题
  - `/mistake-tutor` 结构化复盘 / 苏格拉底启发追问
  - `/mistake-report` 学情诊断报告生成与导出
  - `/mistake-quiz` 变式出题与主观题批改

## 安装方式

本仓库已包含预构建产物（`dist/server/index.mjs`、`dist/server/sql-wasm.wasm`、`dist/ui/board.html`），无需安装依赖即可直接作为 Antigravity 插件使用。

### 方式 1：使用 `agy` CLI 安装
```bash
git clone https://github.com/2948413741/mistake-studio.git
agy plugin validate ./mistake-studio --strict
agy plugin install ./mistake-studio
```

### 方式 2：手动安装到全局插件目录
```bash
git clone https://github.com/2948413741/mistake-studio.git ~/.gemini/config/plugins/mistake-studio
```
重启或刷新 Antigravity App 后，即可在侧边栏 Plugins 中打开 **错题看板**，或在对话中输入 `/mistake-capture` 开始使用。

## 本地开发与验证

```bash
npm install
npm run typecheck
npm run build
npm test
```

## 目录结构

```text
mistake-studio/
├── plugin.json              # Antigravity 插件清单
├── mcp_config.json          # MCP stdio 配置（command: "node"）
├── rules/AGENTS.md          # 双模式教学与看板联动规范
├── skills/                  # 5 个开箱即用的斜杠技能
├── src/server/              # TypeScript MCP Server（sql.js / jimp / pdf-lib / pdfjs-dist）
├── src/ui/                  # React + Vite 单文件侧边栏看板（KaTeX / highlight.js）
├── dist/                    # 预构建零依赖产物（随仓库提交）
└── tests/                   # 单元测试与 MCP stdio 端到端测试
```
