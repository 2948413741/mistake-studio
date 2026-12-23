import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  BarChart3,
  BookOpen,
  FileText,
  HelpCircle,
  PenTool,
  RefreshCw,
  Settings as SettingsIcon,
  Sparkles,
  X,
} from "lucide-react";
import { AnalyticsTab } from "./components/AnalyticsTab";
import { MistakesTab } from "./components/MistakesTab";
import { PendingBatchModal } from "./components/PendingBatchModal";
import { PracticeTab } from "./components/PracticeTab";
import { ReportsTab } from "./components/ReportsTab";
import { SettingsModal } from "./components/SettingsModal";
import {
  callAppTool,
  connectMcpBridge,
  sendPromptToAgent,
  syncSelectedMistakesContext,
} from "./lib/mcp-bridge";
import type {
  BoardNavigationIntent,
  BoardState,
  PendingBatch,
  TabKey,
} from "./types";

const EMPTY_STATE: BoardState = {
  revision: 0,
  settings: {
    markdownVaultDir: "~/MistakeBook",
    autoSyncMarkdown: true,
    subjects: ["数学", "物理", "化学", "英语", "计算机", "通用"],
    errorCausePresets: ["概念不清", "审题失误", "计算粗心", "思路卡壳", "记忆遗忘", "方法不熟"],
    tutorModeDefault: "structured",
  },
  mistakes: [],
  pendingBatches: [],
  stats: {
    days: 30,
    subjectFilter: null,
    kpi: {
      totalMistakes: 0,
      unmasteredCount: 0,
      learningCount: 0,
      consolidatingCount: 0,
      masteredCount: 0,
      masteryRate: 0,
      totalPractices: 0,
    },
    masteryDistribution: [
      { level: "unmastered", label: "未掌握", count: 0 },
      { level: "learning", label: "初步理解", count: 0 },
      { level: "consolidating", label: "需巩固", count: 0 },
      { level: "mastered", label: "已掌握", count: 0 },
    ],
    errorCauseBreakdown: [],
    subjectBreakdown: [],
    weakPoints: [],
    trends: [],
  },
  reports: [],
  practiceSets: [],
};

export const App: React.FC = () => {
  const [connected, setConnected] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(false);
  const [board, setBoard] = useState<BoardState>(EMPTY_STATE);
  const [tab, setTab] = useState<TabKey>("mistakes");
  const [analyticsDays, setAnalyticsDays] = useState(30);
  const [analyticsSubject, setAnalyticsSubject] = useState("全部");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [focusedMistakeId, setFocusedMistakeId] = useState<string | null>(null);
  const [focusedReportId, setFocusedReportId] = useState<string | null>(null);
  const [focusedPracticeSetId, setFocusedPracticeSetId] = useState<string | null>(null);
  const [externalSubjectFilter, setExternalSubjectFilter] = useState("");
  const [externalTagFilter, setExternalTagFilter] = useState("");
  const [activeBatch, setActiveBatch] = useState<PendingBatch | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toast, setToast] = useState<{ msg: string; tone: "info" | "success" | "warn" } | null>(
    null
  );

  const notify = useCallback((msg: string, tone: "info" | "success" | "warn" = "info") => {
    setToast({ msg, tone });
  }, []);

  const refreshBoard = useCallback(
    async (opts?: { days?: number; subjectFilter?: string }) => {
      setLoading(true);
      try {
        const nextDays = opts?.days ?? analyticsDays;
        const nextSubject = opts?.subjectFilter ?? analyticsSubject;
        const data = await callAppTool<BoardState>("ui_get_board_state", {
          days: nextDays,
          subjectFilter: nextSubject === "全部" ? undefined : nextSubject,
        });
        if (data && data.mistakes) {
          setBoard(data);
        }
        return data;
      } catch (err) {
        console.warn("[mistake-studio-ui] refresh failed:", err);
        return null;
      } finally {
        setLoading(false);
      }
    },
    [analyticsDays, analyticsSubject]
  );

  const applyIntent = useCallback(
    async (intent: BoardNavigationIntent, shouldRefresh: boolean) => {
      if (intent.tab) setTab(intent.tab);
      if (intent.focusMistakeId) {
        setTab("mistakes");
        setFocusedMistakeId(intent.focusMistakeId);
      }
      if (intent.reportId) {
        setTab("reports");
        setFocusedReportId(intent.reportId);
      }
      if (intent.practiceSetId) {
        setTab("practice");
        setFocusedPracticeSetId(intent.practiceSetId);
      }
      if (intent.subjectFilter) {
        setExternalSubjectFilter(intent.subjectFilter);
      }
      if (intent.notice) {
        notify(intent.notice, "success");
      }

      if (shouldRefresh) {
        const fresh = await refreshBoard();
        if (intent.pendingBatchId && fresh?.pendingBatches) {
          const target = fresh.pendingBatches.find((b) => b.id === intent.pendingBatchId);
          if (target) setActiveBatch(target);
        }
      }
    },
    [notify, refreshBoard]
  );

  useEffect(() => {
    let mounted = true;
    connectMcpBridge({
      onStatusChange: (ok) => {
        if (mounted) setConnected(ok);
      },
      onIntent: (intent, shouldRefresh) => {
        if (mounted) void applyIntent(intent, shouldRefresh);
      },
    }).then((ok) => {
      if (mounted && ok) {
        void refreshBoard();
      }
    });
    return () => {
      mounted = false;
    };
  }, [applyIntent, refreshBoard]);

  // Keep selectedIds valid and synced to Agent context
  const selectedMistakes = useMemo(
    () => board.mistakes.filter((m) => selectedIds.includes(m.id)),
    [board.mistakes, selectedIds]
  );

  useEffect(() => {
    if (!connected) return;
    void syncSelectedMistakesContext(selectedMistakes).catch(() => {});
  }, [connected, selectedMistakes]);

  const handleToggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleTriggerAgent = async (prompt: string) => {
    const res = await sendPromptToAgent(prompt);
    if (res.sent) {
      notify("已发送到 Agent 对话区执行", "success");
    } else if (res.copied) {
      notify("当前宿主不支持自动发消息，已将指令复制到剪贴板，请直接粘贴发送", "warn");
    } else {
      notify("请在左侧对话区直接向 Agent 发送对应指令", "warn");
    }
  };

  const handleAnalyticsFilter = async (nextDays: number, nextSubject: string) => {
    setAnalyticsDays(nextDays);
    setAnalyticsSubject(nextSubject);
    if (connected) {
      await refreshBoard({ days: nextDays, subjectFilter: nextSubject });
    }
  };

  const pendingCount = board.pendingBatches.length;

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="header-top">
          <div className="brand">
            <span className="brand-mark">M</span>
            <span>Mistake Studio</span>
          </div>
          <div className="header-actions">
            <button
              className="btn btn-icon"
              title="刷新看板"
              onClick={() => void refreshBoard()}
              disabled={loading || !connected}
            >
              <RefreshCw size={15} className={loading ? "spin" : ""} />
            </button>
            <button
              className="btn btn-icon"
              title="设置与 Markdown 镜像"
              onClick={() => setSettingsOpen(true)}
            >
              <SettingsIcon size={15} />
            </button>
          </div>
        </div>

        <nav className="tab-bar">
          <button
            className={`tab-btn ${tab === "mistakes" ? "active" : ""}`}
            onClick={() => setTab("mistakes")}
          >
            <BookOpen size={13} />
            错题库
            {pendingCount > 0 && <span className="badge-dot">{pendingCount}</span>}
          </button>
          <button
            className={`tab-btn ${tab === "analytics" ? "active" : ""}`}
            onClick={() => setTab("analytics")}
          >
            <BarChart3 size={13} />
            学情统计
          </button>
          <button
            className={`tab-btn ${tab === "reports" ? "active" : ""}`}
            onClick={() => setTab("reports")}
          >
            <FileText size={13} />
            诊断报告
          </button>
          <button
            className={`tab-btn ${tab === "practice" ? "active" : ""}`}
            onClick={() => setTab("practice")}
          >
            <PenTool size={13} />
            在线刷题
          </button>
        </nav>
      </header>

      {connected === false && (
        <div className="toast-banner warn">
          <span>当前为独立预览模式（未连接 Antigravity 宿主），请在 Antigravity App 侧边栏打开插件以启用完整读写与联动。</span>
        </div>
      )}

      {toast && (
        <div className={`toast-banner ${toast.tone}`}>
          <span>{toast.msg}</span>
          <button
            className="btn btn-icon"
            style={{ padding: 2, color: "inherit" }}
            onClick={() => setToast(null)}
          >
            <X size={13} />
          </button>
        </div>
      )}

      <main className="app-body">
        {tab === "mistakes" && (
          <MistakesTab
            mistakes={board.mistakes}
            pendingBatches={board.pendingBatches}
            settings={board.settings}
            selectedIds={selectedIds}
            onToggleSelect={handleToggleSelect}
            onClearSelection={() => setSelectedIds([])}
            focusedId={focusedMistakeId}
            onFocusChange={setFocusedMistakeId}
            externalSubjectFilter={externalSubjectFilter}
            externalTagFilter={externalTagFilter}
            onClearExternalFilters={() => {
              setExternalSubjectFilter("");
              setExternalTagFilter("");
            }}
            onOpenBatch={(batch) => setActiveBatch(batch)}
            onTriggerAgent={handleTriggerAgent}
            onRefresh={async () => {
              await refreshBoard();
            }}
            onNotify={notify}
          />
        )}

        {tab === "analytics" && (
          <AnalyticsTab
            stats={board.stats}
            settings={board.settings}
            days={analyticsDays}
            subjectFilter={analyticsSubject}
            onFilterChange={handleAnalyticsFilter}
            onJumpToTopic={(sub, t) => {
              setExternalSubjectFilter(sub);
              setExternalTagFilter(t);
              setFocusedMistakeId(null);
              setTab("mistakes");
            }}
            onTriggerWeakPointQuiz={(topic, sub, ids) =>
              void handleTriggerAgent(
                `请针对薄弱知识点「${topic}」（学科：${sub}，关联错题 ID：${ids.join(", ")}）生成一套 5 题的专项变式巩固卷，包含客观题与主观题，调用 create_practice_set 并打开在线刷题区。`
              )
            }
          />
        )}

        {tab === "reports" && (
          <ReportsTab
            reports={board.reports}
            focusedReportId={focusedReportId}
            onFocusReport={setFocusedReportId}
            onTriggerAgent={handleTriggerAgent}
            onNotify={notify}
          />
        )}

        {tab === "practice" && (
          <PracticeTab
            practiceSets={board.practiceSets}
            focusedSetId={focusedPracticeSetId}
            onFocusSet={setFocusedPracticeSetId}
            onTriggerAgent={handleTriggerAgent}
            onRefresh={async () => {
              await refreshBoard();
            }}
            onNotify={notify}
          />
        )}
      </main>

      {selectedMistakes.length > 0 && tab === "mistakes" && !focusedMistakeId && (
        <div className="selection-bar">
          <div className="selection-info">
            已同步 {selectedMistakes.length} 道错题到 Agent 上下文
          </div>
          <div className="selection-actions">
            <button
              className="btn btn-sm btn-primary"
              onClick={() =>
                void handleTriggerAgent(
                  `请深度复盘我当前选中的 ${selectedMistakes.length} 道错题（ID: ${selectedMistakes.map((m) => m.id).join(", ")}），对比它们的共性错因并给出针对性破题规律。`
                )
              }
            >
              <Sparkles size={11} /> 深度复盘
            </button>
            <button
              className="btn btn-sm"
              onClick={() =>
                void handleTriggerAgent(
                  `请切换为【苏格拉底启发追问】模式，针对我选中的 ${selectedMistakes.length} 道错题（ID: ${selectedMistakes.map((m) => m.id).join(", ")}），从最关键的第一道开始逐步引导我思考。`
                )
              }
            >
              <HelpCircle size={11} /> 苏格拉底
            </button>
            <button
              className="btn btn-sm"
              onClick={() =>
                void handleTriggerAgent(
                  `请根据我选中的 ${selectedMistakes.length} 道错题（ID: ${selectedMistakes.map((m) => m.id).join(", ")}）生成一套针对性的变式练习卷，调用 create_practice_set 并打开在线刷题区。`
                )
              }
            >
              出变式题
            </button>
          </div>
        </div>
      )}

      {activeBatch && (
        <PendingBatchModal
          batch={activeBatch}
          settings={board.settings}
          onClose={() => setActiveBatch(null)}
          onCommitted={(msg) => {
            setActiveBatch(null);
            notify(msg, "success");
            void refreshBoard();
          }}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          settings={board.settings}
          onClose={() => setSettingsOpen(false)}
          onSaved={(msg) => {
            setSettingsOpen(false);
            notify(msg, "success");
            void refreshBoard();
          }}
        />
      )}
    </div>
  );
};
