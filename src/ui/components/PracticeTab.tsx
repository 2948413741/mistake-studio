import React, { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Printer, Send, Sparkles, XCircle } from "lucide-react";
import { callAppTool } from "../lib/mcp-bridge";
import {
  QUESTION_TYPE_LABELS,
  type PracticeQuestion,
  type PracticeSet,
} from "../types";
import { RichContent } from "./RichContent";

interface PracticeTabProps {
  practiceSets: PracticeSet[];
  focusedSetId: string | null;
  onFocusSet: (id: string | null) => void;
  onTriggerAgent: (prompt: string) => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, tone?: "info" | "success" | "warn") => void;
}

function isObjective(q: PracticeQuestion): boolean {
  return (
    q.type === "single_choice" ||
    q.type === "multi_choice" ||
    q.type === "true_false" ||
    q.type === "fill_blank"
  );
}

export const PracticeTab: React.FC<PracticeTabProps> = ({
  practiceSets,
  focusedSetId,
  onFocusSet,
  onTriggerAgent,
  onRefresh,
  onNotify,
}) => {
  const activeSet = useMemo(
    () =>
      practiceSets.find((s) => s.id === focusedSetId) ??
      practiceSets[0] ??
      null,
    [practiceSets, focusedSetId]
  );

  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [previewSubIds, setPreviewSubIds] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [exportInfo, setExportInfo] = useState<{ htmlPath: string; mdPath: string } | null>(null);
  const [masteryBanner, setMasteryBanner] = useState<string | null>(null);

  useEffect(() => {
    setExportInfo(null);
    setMasteryBanner(null);
    setPreviewSubIds({});
    if (!activeSet) {
      setAnswers({});
      return;
    }
    const map: Record<string, string> = {};
    for (const q of activeSet.questions) {
      map[q.id] = q.userAnswer ?? "";
    }
    setAnswers(map);
  }, [activeSet?.id]);

  const updateAnswer = (q: PracticeQuestion, val: string, persistNow = true) => {
    setAnswers((prev) => ({ ...prev, [q.id]: val }));
    if (persistNow && activeSet) {
      void callAppTool("ui_save_draft_answer", {
        practiceSetId: activeSet.id,
        questionId: q.id,
        userAnswer: val,
      }).catch(() => {});
    }
  };

  const toggleMultiOption = (q: PracticeQuestion, key: string) => {
    const cur = (answers[q.id] ?? "")
      .toUpperCase()
      .replace(/[^A-Z]/g, "")
      .split("")
      .filter(Boolean);
    const set = new Set(cur);
    if (set.has(key.toUpperCase())) set.delete(key.toUpperCase());
    else set.add(key.toUpperCase());
    const next = Array.from(set).sort().join("");
    updateAnswer(q, next, true);
  };

  const handleGradeObjective = async () => {
    if (!activeSet) return;
    setBusy(true);
    try {
      const res = await callAppTool<{
        gradedObjectiveCount: number;
        pendingSubjectiveCount: number;
        masteryChanges: Array<{ title: string; from: string | null; to: string | null }>;
      }>("ui_submit_objective_answers", {
        practiceSetId: activeSet.id,
        answers,
      });
      await onRefresh();
      const changes = res.masteryChanges ?? [];
      if (changes.length > 0) {
        setMasteryBanner(
          `已自动更新 ${changes.length} 道关联错题掌握度：${changes
            .map((c) => `「${c.title}」(${c.from}→${c.to})`)
            .join("、")}`
        );
      } else {
        setMasteryBanner(null);
      }
      onNotify(
        `已完成 ${res.gradedObjectiveCount} 道客观题判分${res.pendingSubjectiveCount > 0 ? `，另有 ${res.pendingSubjectiveCount} 道主观题待 Agent 批改` : "！"}`,
        "success"
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), "warn");
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitSubjectiveToAgent = async () => {
    if (!activeSet) return;
    const subjectiveQs = activeSet.questions.filter((q) => !isObjective(q));
    if (subjectiveQs.length === 0) return;

    // Eagerly persist latest draft answers before messaging Agent
    await Promise.all(
      subjectiveQs.map((q) =>
        callAppTool("ui_save_draft_answer", {
          practiceSetId: activeSet.id,
          questionId: q.id,
          userAnswer: answers[q.id] ?? "",
        }).catch(() => {})
      )
    );

    const payload = subjectiveQs
      .map(
        (q) =>
          `【第 ${q.index} 题｜questionId=${q.id}｜满分 ${q.maxScore}】\n题干：${q.promptMd}\n评分要点：${q.rubricMd || "按步骤与结论合理给分"}\n学生作答：\n${answers[q.id] || "（空白）"}`
      )
      .join("\n\n---\n\n");

    onTriggerAgent(
      `请批改练习卷「${activeSet.title}」（practiceSetId=${activeSet.id}）中的以下主观题/编程题，给出详细点评与扣分点，然后调用 grade_subjective_answers 写入得分并自动更新关联错题掌握度，最后调用 open_mistake_board(tab="practice", practiceSetId="${activeSet.id}") 刷新看板：\n\n${payload}`
    );
  };

  const handleExportPaper = async () => {
    if (!activeSet) return;
    setBusy(true);
    try {
      const files = await callAppTool<{ htmlPath: string; mdPath: string }>(
        "ui_export_paper",
        { practiceSetId: activeSet.id }
      );
      setExportInfo(files);
      onNotify("已导出题解分离练习卷（HTML 打印分页版 + Markdown）", "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), "warn");
    } finally {
      setBusy(false);
    }
  };

  if (practiceSets.length === 0) {
    return (
      <div className="empty-state">
        <Sparkles size={22} style={{ marginBottom: 6, opacity: 0.65 }} />
        <div style={{ fontWeight: 600, marginBottom: 4 }}>暂无练习卷 / 变式测验</div>
        <div style={{ fontSize: 12, marginBottom: 12 }}>
          你可以从错题详情、学情统计薄弱点或诊断报告里一键出题，或者直接让 Agent 组一份综合巩固卷。
        </div>
        <button
          className="btn btn-primary btn-sm"
          onClick={() =>
            onTriggerAgent(
              "请查看我当前掌握度最低的错题（list_mistakes），帮我生成一套 5 题的变式巩固卷（混合单选、填空和 1 道解答/编程题），调用 create_practice_set 并打开在线刷题区。"
            )
          }
        >
          <Sparkles size={12} /> 让 Agent 出新卷
        </button>
      </div>
    );
  }

  const hasObjective = activeSet ? activeSet.questions.some(isObjective) : false;
  const hasSubjective = activeSet ? activeSet.questions.some((q) => !isObjective(q)) : false;

  return (
    <>
      <div className="row-between" style={{ flexWrap: "nowrap" }}>
        <select
          className="select"
          style={{ flex: 1, minWidth: 0 }}
          value={activeSet?.id ?? ""}
          onChange={(e) => onFocusSet(e.target.value)}
        >
          {practiceSets.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}（{s.totalScore}/{s.maxTotalScore}分）
            </option>
          ))}
        </select>
        <button
          className="btn btn-sm"
          disabled={busy || !activeSet}
          onClick={() => void handleExportPaper()}
          title="导出可打印试卷（题目页与答案解析页分离）"
        >
          <Printer size={13} /> 导出试卷
        </button>
      </div>

      {exportInfo && (
        <div className="card" style={{ fontSize: 11.5 }}>
          <div style={{ fontWeight: 600, marginBottom: 4 }}>已导出题解分离练习卷</div>
          <div className="mono muted" style={{ wordBreak: "break-all" }}>
            HTML: {exportInfo.htmlPath}
          </div>
          <div className="mono muted" style={{ wordBreak: "break-all" }}>
            MD: {exportInfo.mdPath}
          </div>
        </div>
      )}

      {masteryBanner && (
        <div className="card" style={{ fontSize: 12, background: "var(--ms-success-soft)" }}>
          {masteryBanner}
        </div>
      )}

      {activeSet && (
        <>
          <div className="card">
            <div className="row-between">
              <div>
                <div style={{ fontWeight: 700 }}>
                  <RichContent text={activeSet.title} inline />
                </div>
                <div className="muted" style={{ fontSize: 11.5 }}>
                  {activeSet.subject} · {activeSet.targetTopic || "综合巩固"} · 共{" "}
                  {activeSet.questions.length} 题
                </div>
              </div>
              <span className="chip chip-accent">
                得分 {activeSet.totalScore}/{activeSet.maxTotalScore}
              </span>
            </div>
          </div>

          {activeSet.questions.map((q) => {
            const val = answers[q.id] ?? "";
            const graded = q.gradedBy !== null && q.gradedBy !== undefined;
            return (
              <div key={q.id} className="card">
                <div className="row-between" style={{ marginBottom: 6 }}>
                  <div className="row-wrap">
                    <span style={{ fontWeight: 700 }}>第 {q.index} 题</span>
                    <span className="chip">{QUESTION_TYPE_LABELS[q.type]}</span>
                    <span className="muted" style={{ fontSize: 11 }}>
                      {q.maxScore} 分
                    </span>
                  </div>
                  {graded && (
                    <span
                      className="chip"
                      style={{
                        color: q.isCorrect ? "var(--ms-success)" : "var(--ms-danger)",
                        background: q.isCorrect
                          ? "var(--ms-success-soft)"
                          : "var(--ms-danger-soft)",
                      }}
                    >
                      {q.isCorrect ? <CheckCircle2 size={11} /> : <XCircle size={11} />}
                      {q.score}/{q.maxScore}
                    </span>
                  )}
                </div>

                <RichContent text={q.promptMd} />

                <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 6 }}>
                  {q.type === "single_choice" &&
                    (q.options ?? []).map((opt) => {
                      const picked = val.trim().toUpperCase() === opt.key.toUpperCase();
                      const isKey =
                        graded &&
                        (q.correctAnswer ?? "").trim().toUpperCase() ===
                          opt.key.toUpperCase();
                      const cls = [
                        "option-btn",
                        picked ? "selected" : "",
                        graded && isKey ? "correct" : "",
                        graded && picked && !isKey ? "wrong" : "",
                      ]
                        .filter(Boolean)
                        .join(" ");
                      return (
                        <button
                          key={opt.key}
                          className={cls}
                          onClick={() => updateAnswer(q, opt.key, true)}
                        >
                          <span className="option-key">{opt.key}.</span>
                          <RichContent text={opt.text} />
                        </button>
                      );
                    })}

                  {q.type === "multi_choice" &&
                    (q.options ?? []).map((opt) => {
                      const pickedSet = new Set(
                        val
                          .toUpperCase()
                          .replace(/[^A-Z]/g, "")
                          .split("")
                      );
                      const picked = pickedSet.has(opt.key.toUpperCase());
                      return (
                        <button
                          key={opt.key}
                          className={`option-btn ${picked ? "selected" : ""}`}
                          onClick={() => toggleMultiOption(q, opt.key)}
                        >
                          <span className="option-key">[{picked ? "✓" : " "}] {opt.key}.</span>
                          <RichContent text={opt.text} />
                        </button>
                      );
                    })}

                  {q.type === "true_false" && (
                    <div className="row-wrap">
                      {[
                        { key: "对", label: "正确 (√)" },
                        { key: "错", label: "错误 (×)" },
                      ].map((opt) => (
                        <button
                          key={opt.key}
                          className={`btn btn-sm ${val === opt.key ? "btn-primary" : ""}`}
                          onClick={() => updateAnswer(q, opt.key, true)}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {q.type === "fill_blank" && (
                    <input
                      className="input"
                      placeholder="输入你的答案…"
                      value={val}
                      onChange={(e) => updateAnswer(q, e.target.value, false)}
                      onBlur={() => updateAnswer(q, answers[q.id] ?? "", true)}
                    />
                  )}

                  {(q.type === "subjective" || q.type === "code") && (
                    <div className="form-grid">
                      {q.type === "subjective" && (
                        <div className="row-between">
                          <span className="muted" style={{ fontSize: 11 }}>
                            支持 Markdown / LaTeX 公式
                          </span>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() =>
                              setPreviewSubIds((prev) => ({ ...prev, [q.id]: !prev[q.id] }))
                            }
                          >
                            {previewSubIds[q.id] ? "继续编辑" : "预览公式"}
                          </button>
                        </div>
                      )}
                      {q.type === "subjective" && previewSubIds[q.id] ? (
                        <div className="section-box">
                          <RichContent text={val || "（尚未输入作答内容）"} />
                        </div>
                      ) : (
                        <textarea
                          className={`textarea ${q.type === "code" ? "code-input" : ""}`}
                          placeholder={
                            q.type === "code"
                              ? "在此粘贴或编写你的代码…"
                              : "在此写下你的解题步骤（支持 Markdown / LaTeX）；也可以直接把草稿照片发到左侧对话区让 Agent 批改"
                          }
                          value={val}
                          onChange={(e) => updateAnswer(q, e.target.value, false)}
                          onBlur={() => updateAnswer(q, answers[q.id] ?? "", true)}
                        />
                      )}
                    </div>
                  )}
                </div>

                {graded && (
                  <div className="detail-block" style={{ marginTop: 10 }}>
                    {q.correctAnswer && (
                      <div className="section-box section-box-correct" style={{ fontSize: 12.5 }}>
                        <div className="section-label">参考答案</div>
                        <RichContent text={q.correctAnswer} inline />
                      </div>
                    )}
                    {q.aiFeedbackMd && (
                      <div className="section-box section-box-takeaway" style={{ fontSize: 12.5 }}>
                        <div className="section-label">Agent 批改点评</div>
                        <RichContent text={q.aiFeedbackMd} />
                      </div>
                    )}
                    {q.explanationMd && (
                      <div className="section-box" style={{ fontSize: 12.5 }}>
                        <div className="section-label">解析</div>
                        <RichContent text={q.explanationMd} />
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          <div className="row-wrap" style={{ paddingBottom: 8 }}>
            {hasObjective && (
              <button
                className="btn btn-primary"
                disabled={busy}
                onClick={() => void handleGradeObjective()}
              >
                <CheckCircle2 size={14} /> 提交客观题判分
              </button>
            )}
            {hasSubjective && (
              <button
                className="btn"
                style={{
                  borderColor: "var(--ms-accent)",
                  color: "var(--ms-accent)",
                }}
                disabled={busy}
                onClick={() => void handleSubmitSubjectiveToAgent()}
              >
                <Send size={13} /> 提交主观题给 Agent 批改
              </button>
            )}
          </div>
        </>
      )}
    </>
  );
};
