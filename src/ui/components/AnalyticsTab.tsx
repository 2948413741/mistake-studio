import React from "react";
import { Sparkles } from "lucide-react";
import { MASTERY_META, type LearningStats, type Settings } from "../types";

interface AnalyticsTabProps {
  stats: LearningStats;
  settings: Settings;
  days: number;
  subjectFilter: string;
  onFilterChange: (nextDays: number, nextSubject: string) => void;
  onJumpToTopic: (subject: string, tag: string) => void;
  onTriggerWeakPointQuiz: (topic: string, subject: string, mistakeIds: string[]) => void;
}

export const AnalyticsTab: React.FC<AnalyticsTabProps> = ({
  stats,
  settings,
  days,
  subjectFilter,
  onFilterChange,
  onJumpToTopic,
  onTriggerWeakPointQuiz,
}) => {
  const maxCause = Math.max(1, ...stats.errorCauseBreakdown.map((c) => c.count));
  const maxTrend = Math.max(1, ...stats.trends.map((t) => Math.max(t.added, t.practiced)));
  const totalDist = Math.max(1, stats.kpi.totalMistakes);

  return (
    <>
      <div className="row-between">
        <div className="row-wrap">
          <button
            className={`btn btn-sm ${days === 7 ? "btn-primary" : ""}`}
            onClick={() => onFilterChange(7, subjectFilter)}
          >
            近 7 天
          </button>
          <button
            className={`btn btn-sm ${days === 30 ? "btn-primary" : ""}`}
            onClick={() => onFilterChange(30, subjectFilter)}
          >
            近 30 天
          </button>
        </div>
        <select
          className="select"
          style={{ width: "auto" }}
          value={subjectFilter}
          onChange={(e) => onFilterChange(days, e.target.value)}
        >
          <option value="全部">全部学科</option>
          {Array.from(
            new Set([
              ...settings.subjects,
              ...stats.subjectBreakdown.map((s) => s.subject),
            ])
          ).map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-val">{stats.kpi.totalMistakes}</div>
          <div className="kpi-label">总错题数</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-val" style={{ color: "var(--ms-danger)" }}>
            {stats.kpi.unmasteredCount + stats.kpi.learningCount}
          </div>
          <div className="kpi-label">待攻克</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-val" style={{ color: "var(--ms-success)" }}>
            {stats.kpi.masteryRate}%
          </div>
          <div className="kpi-label">掌握率</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-val" style={{ color: "var(--ms-accent)" }}>
            {stats.kpi.totalPractices}
          </div>
          <div className="kpi-label">累计练习</div>
        </div>
      </div>

      <div className="card">
        <div className="section-label" style={{ marginBottom: 8 }}>
          掌握度分布
        </div>
        <div className="seg-bar">
          {stats.masteryDistribution
            .filter((d) => d.count > 0)
            .map((d) => (
              <div
                key={d.level}
                style={{
                  width: `${(d.count / totalDist) * 100}%`,
                  background: MASTERY_META[d.level].color,
                }}
                title={`${d.label}: ${d.count}`}
              />
            ))}
        </div>
        <div className="row-wrap" style={{ marginTop: 8 }}>
          {stats.masteryDistribution.map((d) => (
            <span key={d.level} className="chip">
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 2,
                  background: MASTERY_META[d.level].color,
                  display: "inline-block",
                }}
              />
              {d.label} {d.count}
            </span>
          ))}
        </div>
      </div>

      <div className="card">
        <div className="section-label" style={{ marginBottom: 8 }}>
          错因分布
        </div>
        {stats.errorCauseBreakdown.length === 0 ? (
          <div className="muted" style={{ fontSize: 12 }}>
            暂无错因统计数据
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
            {stats.errorCauseBreakdown.map((item) => {
              const pct = Math.max(4, Math.round((item.count / maxCause) * 100));
              return (
                <div key={item.cause}>
                  <div className="row-between" style={{ fontSize: 12, marginBottom: 2 }}>
                    <span>{item.cause}</span>
                    <span className="muted">{item.count} 题</span>
                  </div>
                  <div
                    style={{
                      height: 8,
                      borderRadius: 999,
                      background: "var(--ms-surface-muted)",
                      overflow: "hidden",
                    }}
                  >
                    <div
                      style={{
                        width: `${pct}%`,
                        height: "100%",
                        background: "var(--ms-accent)",
                        borderRadius: 999,
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="card">
        <div className="section-label" style={{ marginBottom: 6 }}>
          薄弱知识点排行
        </div>
        {stats.weakPoints.length === 0 ? (
          <div className="muted" style={{ fontSize: 12 }}>
            录入带标签的错题后，这里会自动算出最需攻克的知识点。
          </div>
        ) : (
          stats.weakPoints.slice(0, 8).map((wp, idx) => (
            <div key={`${wp.subject}-${wp.topic}`} className="weak-row">
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 12.5 }}>
                  {idx + 1}. {wp.topic}
                </div>
                <div className="muted" style={{ fontSize: 11 }}>
                  {wp.subject} · 共 {wp.mistakeCount} 题 · 未掌握 {wp.unmasteredCount}
                </div>
              </div>
              <div className="row-wrap" style={{ flexShrink: 0 }}>
                <button
                  className="btn btn-sm"
                  onClick={() => onJumpToTopic(wp.subject, wp.topic)}
                >
                  看错题
                </button>
                <button
                  className="btn btn-sm btn-primary"
                  onClick={() =>
                    onTriggerWeakPointQuiz(wp.topic, wp.subject, wp.mistakeIds)
                  }
                >
                  <Sparkles size={11} /> 出专项卷
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      <div className="card">
        <div className="row-between" style={{ marginBottom: 8 }}>
          <span className="section-label">近 {stats.days} 天录入与练习趋势</span>
          <span className="muted" style={{ fontSize: 11 }}>
            蓝=录入 · 绿=练习
          </span>
        </div>
        <svg viewBox="0 0 320 96" width="100%" height="96" role="img" aria-label="趋势图">
          <line x1="0" y1="80" x2="320" y2="80" stroke="var(--ms-border)" strokeWidth="1" />
          {stats.trends.map((t, i) => {
            const slotW = 320 / Math.max(1, stats.trends.length);
            const xBase = i * slotW;
            const barW = Math.max(1.8, (slotW - 2) / 2);
            const hAdd = (t.added / maxTrend) * 68;
            const hPrac = (t.practiced / maxTrend) * 68;
            return (
              <g key={t.date}>
                <title>
                  {t.date}：录入 {t.added}，练习 {t.practiced}（对 {t.correct}）
                </title>
                {t.added > 0 && (
                  <rect
                    x={xBase + 1}
                    y={80 - hAdd}
                    width={barW}
                    height={hAdd}
                    rx="1.5"
                    fill="#3b82f6"
                  />
                )}
                {t.practiced > 0 && (
                  <rect
                    x={xBase + 1 + barW}
                    y={80 - hPrac}
                    width={barW}
                    height={hPrac}
                    rx="1.5"
                    fill="#10b981"
                  />
                )}
              </g>
            );
          })}
          <text x="0" y="93" fill="var(--ms-fg-muted)" fontSize="9">
            {stats.trends[0]?.date.slice(5) ?? ""}
          </text>
          <text x="320" y="93" textAnchor="end" fill="var(--ms-fg-muted)" fontSize="9">
            {stats.trends[stats.trends.length - 1]?.date.slice(5) ?? ""}
          </text>
        </svg>
      </div>
    </>
  );
};
