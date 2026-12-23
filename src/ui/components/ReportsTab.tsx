import React, { useMemo, useState } from "react";
import { ArrowLeft, Download, FileText, Sparkles } from "lucide-react";
import { callAppTool } from "../lib/mcp-bridge";
import { REPORT_TYPE_LABELS, type ReportItem } from "../types";
import { RichContent } from "./RichContent";

interface ReportsTabProps {
  reports: ReportItem[];
  focusedReportId: string | null;
  onFocusReport: (id: string | null) => void;
  onTriggerAgent: (prompt: string) => void;
  onNotify: (msg: string, tone?: "info" | "success" | "warn") => void;
}

export const ReportsTab: React.FC<ReportsTabProps> = ({
  reports,
  focusedReportId,
  onFocusReport,
  onTriggerAgent,
  onNotify,
}) => {
  const [exportInfo, setExportInfo] = useState<{ htmlPath: string; mdPath: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const activeReport = useMemo(
    () => reports.find((r) => r.id === focusedReportId) ?? null,
    [reports, focusedReportId]
  );

  const handleExport = async (reportId: string) => {
    setBusy(true);
    try {
      const files = await callAppTool<{ htmlPath: string; mdPath: string }>(
        "ui_export_report",
        { reportId }
      );
      setExportInfo(files);
      onNotify("报告已导出为独立 HTML（可打印 PDF）与 Markdown", "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), "warn");
    } finally {
      setBusy(false);
    }
  };

  if (activeReport) {
    return (
      <>
        <div className="row-between">
          <button
            className="btn btn-sm"
            onClick={() => {
              setExportInfo(null);
              onFocusReport(null);
            }}
          >
            <ArrowLeft size={13} /> 全部报告
          </button>
          <button
            className="btn btn-sm btn-primary"
            disabled={busy}
            onClick={() => void handleExport(activeReport.id)}
          >
            <Download size={13} /> 导出 HTML / MD
          </button>
        </div>

        {exportInfo && (
          <div className="card" style={{ fontSize: 11.5 }}>
            <div style={{ fontWeight: 600, marginBottom: 4 }}>已导出文件（用浏览器打开 HTML 可打印存 PDF）</div>
            <div className="mono muted" style={{ wordBreak: "break-all" }}>
              HTML: {exportInfo.htmlPath}
            </div>
            <div className="mono muted" style={{ wordBreak: "break-all" }}>
              MD: {exportInfo.mdPath}
            </div>
          </div>
        )}

        <div className="card">
          <div className="tag-row" style={{ marginBottom: 6 }}>
            <span className="chip chip-accent">
              {REPORT_TYPE_LABELS[activeReport.reportType]}
            </span>
            <span className="chip">{activeReport.dateRange}</span>
            {activeReport.subjectFilter && (
              <span className="chip">{activeReport.subjectFilter}</span>
            )}
          </div>
          <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>
            {activeReport.title}
          </div>

          <div className="kpi-grid" style={{ marginBottom: 10 }}>
            <div className="kpi-card">
              <div className="kpi-val">{activeReport.statsSnapshot.totalMistakes}</div>
              <div className="kpi-label">总错题</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-val" style={{ color: "var(--ms-success)" }}>
                {activeReport.statsSnapshot.masteryRate}%
              </div>
              <div className="kpi-label">掌握率</div>
            </div>
          </div>

          <div className="detail-section">
            <div className="section-label">综合诊断</div>
            <RichContent text={activeReport.summaryMd} />
          </div>

          <div className="detail-section">
            <div className="section-label">薄弱知识点（点击一键出专项变式卷）</div>
            {activeReport.weakPoints.length === 0 ? (
              <div className="muted" style={{ fontSize: 12 }}>
                暂无薄弱知识点标签
              </div>
            ) : (
              <div className="row-wrap">
                {activeReport.weakPoints.map((wp) => (
                  <button
                    key={`${wp.subject}-${wp.topic}`}
                    className="btn btn-sm"
                    style={{
                      borderColor: "var(--ms-accent)",
                      color: "var(--ms-accent)",
                      background: "var(--ms-accent-soft)",
                    }}
                    title={wp.reason || "点击触发 Agent 生成该薄弱点的专项变式卷"}
                    onClick={() =>
                      onTriggerAgent(
                        `基于诊断报告「${activeReport.title}」中的薄弱知识点「${wp.topic}」（学科：${wp.subject}，关联错题 ID：${wp.mistakeIds.join(", ") || "请从错题库筛选"}），请生成一套 5 题的专项变式巩固卷（含客观题与主观题），并调用 create_practice_set 推送到在线刷题区。`
                      )
                    }
                  >
                    <Sparkles size={11} /> {wp.topic} · {wp.mistakeCount}题
                  </button>
                ))}
              </div>
            )}
          </div>

          {activeReport.recommendationsMd && (
            <div className="detail-section">
              <div className="section-label">复习与提分建议</div>
              <RichContent text={activeReport.recommendationsMd} />
            </div>
          )}
        </div>
      </>
    );
  }

  return (
    <>
      <div className="card">
        <div className="section-label" style={{ marginBottom: 8 }}>
          让 Agent 生成新诊断报告
        </div>
        <div className="row-wrap">
          <button
            className="btn btn-sm btn-primary"
            onClick={() =>
              onTriggerAgent(
                "请先调用 get_learning_stats(days=7) 和 list_mistakes，生成一份结构化的【本周学情诊断周报】，调用 save_report(reportType='weekly') 保存，并刷新侧边栏诊断报告区。"
              )
            }
          >
            <Sparkles size={12} /> 生成周报
          </button>
          <button
            className="btn btn-sm"
            onClick={() =>
              onTriggerAgent(
                "请先调用 get_learning_stats(days=30) 和 list_mistakes，生成一份【月度学情诊断报告】，调用 save_report(reportType='monthly') 保存并打开侧边栏查看。"
              )
            }
          >
            生成月报
          </button>
          <button
            className="btn btn-sm"
            onClick={() =>
              onTriggerAgent(
                "请帮我针对目前错题最多的学科生成一份【单学科专题复盘报告】，调用 save_report(reportType='subject') 保存并打开看板。"
              )
            }
          >
            单学科专题
          </button>
          <button
            className="btn btn-sm"
            onClick={() =>
              onTriggerAgent(
                "请基于我所有未掌握和初步理解的错题，生成一份【考前薄弱点冲刺报告】并列出优先级复习清单，调用 save_report(reportType='exam_sprint') 保存。"
              )
            }
          >
            考前冲刺
          </button>
        </div>
      </div>

      {reports.length === 0 ? (
        <div className="empty-state">
          <FileText size={22} style={{ marginBottom: 6, opacity: 0.6 }} />
          <div style={{ fontWeight: 600, marginBottom: 4 }}>还没有诊断报告</div>
          <div style={{ fontSize: 12 }}>点击上方按钮即可让 Agent 基于错题库一键生成。</div>
        </div>
      ) : (
        reports.map((r) => (
          <div
            key={r.id}
            className="card card-hover"
            onClick={() => onFocusReport(r.id)}
          >
            <div className="row-between" style={{ marginBottom: 4 }}>
              <span style={{ fontWeight: 700 }}>{r.title}</span>
              <span className="chip chip-accent">{REPORT_TYPE_LABELS[r.reportType]}</span>
            </div>
            <div className="muted" style={{ fontSize: 11.5, marginBottom: 6 }}>
              {r.dateRange} · 错题 {r.statsSnapshot.totalMistakes} 道 · 掌握率{" "}
              {r.statsSnapshot.masteryRate}% · {r.createdAt.slice(0, 10)}
            </div>
            {r.weakPoints.length > 0 && (
              <div className="tag-row">
                {r.weakPoints.slice(0, 3).map((wp) => (
                  <span key={`${wp.subject}-${wp.topic}`} className="chip">
                    {wp.topic}
                  </span>
                ))}
              </div>
            )}
          </div>
        ))
      )}
    </>
  );
};
