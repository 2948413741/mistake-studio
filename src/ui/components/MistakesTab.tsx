import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Edit3,
  HelpCircle,
  Image as ImageIcon,
  Inbox,
  Save,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { callAppTool } from "../lib/mcp-bridge";
import {
  MASTERY_META,
  MASTERY_ORDER,
  type MasteryLevel,
  type MistakeItem,
  type PendingBatch,
  type Settings,
} from "../types";
import { RichContent } from "./RichContent";

interface MistakesTabProps {
  mistakes: MistakeItem[];
  pendingBatches: PendingBatch[];
  settings: Settings;
  selectedIds: string[];
  onToggleSelect: (id: string) => void;
  onClearSelection: () => void;
  focusedId: string | null;
  onFocusChange: (id: string | null) => void;
  externalSubjectFilter: string;
  externalTagFilter: string;
  onClearExternalFilters: () => void;
  onOpenBatch: (batch: PendingBatch) => void;
  onTriggerAgent: (prompt: string) => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, tone?: "info" | "success" | "warn") => void;
}

export const MistakesTab: React.FC<MistakesTabProps> = ({
  mistakes,
  pendingBatches,
  settings,
  selectedIds,
  onToggleSelect,
  onClearSelection,
  focusedId,
  onFocusChange,
  externalSubjectFilter,
  externalTagFilter,
  onClearExternalFilters,
  onOpenBatch,
  onTriggerAgent,
  onRefresh,
  onNotify,
}) => {
  const [query, setQuery] = useState("");
  const [subject, setSubject] = useState(externalSubjectFilter || "全部");
  const [cause, setCause] = useState("全部");
  const [mastery, setMastery] = useState<string>("全部");
  const [tag, setTag] = useState(externalTagFilter || "全部");
  const [assetUrls, setAssetUrls] = useState<Record<string, string>>({});
  const [zoomImg, setZoomImg] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [editPreview, setEditPreview] = useState(false);
  const [draft, setDraft] = useState<MistakeItem | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (externalSubjectFilter) setSubject(externalSubjectFilter);
  }, [externalSubjectFilter]);

  useEffect(() => {
    if (externalTagFilter) setTag(externalTagFilter);
  }, [externalTagFilter]);

  const allSubjects = useMemo(
    () =>
      Array.from(
        new Set([...settings.subjects, ...mistakes.map((m) => m.subject)])
      ),
    [settings.subjects, mistakes]
  );

  const allCauses = useMemo(
    () =>
      Array.from(
        new Set([
          ...settings.errorCausePresets,
          ...mistakes.flatMap((m) => m.errorCauses),
        ])
      ),
    [settings.errorCausePresets, mistakes]
  );

  const allTags = useMemo(
    () => Array.from(new Set(mistakes.flatMap((m) => m.tags))).sort(),
    [mistakes]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return mistakes.filter((m) => {
      if (subject !== "全部" && m.subject !== subject) return false;
      if (cause !== "全部" && !m.errorCauses.includes(cause)) return false;
      if (mastery !== "全部" && m.mastery !== mastery) return false;
      if (tag !== "全部" && !m.tags.includes(tag)) return false;
      if (q) {
        const hay = [
          m.title,
          m.subject,
          m.questionMd,
          m.analysisMd,
          m.keyTakeaway,
          ...m.tags,
          ...m.errorCauses,
        ]
          .join("\n")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [mistakes, subject, cause, mastery, tag, query]);

  const activeMistake = useMemo(
    () => mistakes.find((m) => m.id === focusedId) ?? null,
    [mistakes, focusedId]
  );

  useEffect(() => {
    setEditing(false);
    setEditPreview(false);
    setConfirmDelete(false);
    setDraft(activeMistake);
  }, [activeMistake?.id]);

  useEffect(() => {
    if (!activeMistake || activeMistake.assetIds.length === 0) return;
    let mounted = true;
    activeMistake.assetIds.forEach((aid) => {
      if (assetUrls[aid]) return;
      callAppTool<{ dataUri?: string }>("ui_get_asset_data", { assetId: aid })
        .then((res) => {
          if (mounted && res.dataUri) {
            setAssetUrls((prev) => ({ ...prev, [aid]: res.dataUri! }));
          }
        })
        .catch(() => {});
    });
    return () => {
      mounted = false;
    };
  }, [activeMistake, assetUrls]);

  const handleQuickMastery = async (item: MistakeItem, nextLevel: MasteryLevel) => {
    try {
      await callAppTool("ui_save_mistake", {
        id: item.id,
        title: item.title,
        subject: item.subject,
        tags: item.tags,
        errorCauses: item.errorCauses,
        mastery: nextLevel,
        questionMd: item.questionMd,
        studentAnswerMd: item.studentAnswerMd,
        correctAnswerMd: item.correctAnswerMd,
        analysisMd: item.analysisMd,
        keyTakeaway: item.keyTakeaway,
        source: item.source,
        assetIds: item.assetIds,
      });
      await onRefresh();
      onNotify(`掌握度已更新为「${MASTERY_META[nextLevel].label}」`, "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), "warn");
    }
  };

  const handleSaveEdit = async () => {
    if (!draft) return;
    try {
      await callAppTool("ui_save_mistake", {
        id: draft.id,
        title: draft.title,
        subject: draft.subject,
        tags: draft.tags,
        errorCauses: draft.errorCauses,
        mastery: draft.mastery,
        questionMd: draft.questionMd,
        studentAnswerMd: draft.studentAnswerMd,
        correctAnswerMd: draft.correctAnswerMd,
        analysisMd: draft.analysisMd,
        keyTakeaway: draft.keyTakeaway,
        source: draft.source,
        assetIds: draft.assetIds,
      });
      setEditing(false);
      await onRefresh();
      onNotify("错题修改已保存并同步镜像", "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), "warn");
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await callAppTool("ui_delete_mistake", { id });
      onFocusChange(null);
      await onRefresh();
      onNotify("错题已删除并清理镜像文件", "info");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), "warn");
    }
  };

  if (activeMistake) {
    return (
      <>
        <div className="row-between">
          <button className="btn btn-sm" onClick={() => onFocusChange(null)}>
            <ArrowLeft size={13} /> 返回列表
          </button>
          <div className="row-wrap">
            {editing ? (
              <>
                <button className="btn btn-sm" onClick={() => setEditing(false)}>
                  取消
                </button>
                <button className="btn btn-sm btn-primary" onClick={handleSaveEdit}>
                  <Save size={13} /> 保存
                </button>
              </>
            ) : (
              <>
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    setDraft(activeMistake);
                    setEditing(true);
                  }}
                >
                  <Edit3 size={13} /> 编辑
                </button>
                {confirmDelete ? (
                  <button
                    className="btn btn-sm btn-danger"
                    onClick={() => handleDelete(activeMistake.id)}
                  >
                    确认删除
                  </button>
                ) : (
                  <button
                    className="btn btn-sm btn-danger"
                    onClick={() => setConfirmDelete(true)}
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        <div className="card detail-card">
          {editing && draft ? (
            <div className="form-grid">
              <div className="row-between">
                <span className="section-label">编辑错题内容</span>
                <div className="mini-segment">
                  <button
                    type="button"
                    className={`mini-seg-btn ${!editPreview ? "active" : ""}`}
                    onClick={() => setEditPreview(false)}
                  >
                    编辑源码
                  </button>
                  <button
                    type="button"
                    className={`mini-seg-btn ${editPreview ? "active" : ""}`}
                    onClick={() => setEditPreview(true)}
                  >
                    效果预览
                  </button>
                </div>
              </div>

              {editPreview ? (
                <div className="form-grid">
                  <div className="section-box">
                    <div className="section-label">标题预览</div>
                    <div style={{ fontSize: 15, fontWeight: 700 }}>
                      <RichContent text={draft.title || "（未填标题）"} inline />
                    </div>
                  </div>
                  <div className="section-box">
                    <div className="section-label">题目内容</div>
                    <RichContent text={draft.questionMd || "（空）"} />
                  </div>
                  {draft.studentAnswerMd && (
                    <div className="section-box section-box-wrong">
                      <div className="section-label">我的原错误作答</div>
                      <RichContent text={draft.studentAnswerMd} />
                    </div>
                  )}
                  {draft.correctAnswerMd && (
                    <div className="section-box section-box-correct">
                      <div className="section-label">正确答案</div>
                      <RichContent text={draft.correctAnswerMd} />
                    </div>
                  )}
                  {draft.analysisMd && (
                    <div className="section-box">
                      <div className="section-label">结构化深度解析</div>
                      <RichContent text={draft.analysisMd} />
                    </div>
                  )}
                  {draft.keyTakeaway && (
                    <div className="section-box section-box-takeaway">
                      <div className="section-label">避坑要点 / 举一反三</div>
                      <RichContent text={draft.keyTakeaway} />
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <div>
                    <label className="field-label">标题</label>
                    <input
                      className="input"
                      value={draft.title}
                      onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                    />
                  </div>
                  <div className="row-wrap" style={{ flexWrap: "nowrap" }}>
                    <div style={{ flex: 1 }}>
                      <label className="field-label">学科</label>
                      <select
                        className="select"
                        value={draft.subject}
                        onChange={(e) => setDraft({ ...draft, subject: e.target.value })}
                      >
                        {allSubjects.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div style={{ flex: 1 }}>
                      <label className="field-label">来源</label>
                      <input
                        className="input"
                        value={draft.source}
                        onChange={(e) => setDraft({ ...draft, source: e.target.value })}
                      />
                    </div>
                  </div>
                  <div>
                    <label className="field-label">知识点标签（逗号分隔）</label>
                    <input
                      className="input"
                      value={draft.tags.join(", ")}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          tags: e.target.value
                            .split(/[,，]/)
                            .map((v) => v.trim())
                            .filter(Boolean),
                        })
                      }
                    />
                  </div>
                  <div>
                    <label className="field-label">错因（逗号分隔）</label>
                    <input
                      className="input"
                      value={draft.errorCauses.join(", ")}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          errorCauses: e.target.value
                            .split(/[,，]/)
                            .map((v) => v.trim())
                            .filter(Boolean),
                        })
                      }
                    />
                  </div>
                  <div>
                    <label className="field-label">题干（Markdown / LaTeX / 代码块）</label>
                    <textarea
                      className="textarea"
                      value={draft.questionMd}
                      onChange={(e) => setDraft({ ...draft, questionMd: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="field-label">我的原错误作答</label>
                    <textarea
                      className="textarea"
                      value={draft.studentAnswerMd}
                      onChange={(e) => setDraft({ ...draft, studentAnswerMd: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="field-label">正确答案</label>
                    <textarea
                      className="textarea"
                      value={draft.correctAnswerMd}
                      onChange={(e) => setDraft({ ...draft, correctAnswerMd: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="field-label">深度解析</label>
                    <textarea
                      className="textarea"
                      value={draft.analysisMd}
                      onChange={(e) => setDraft({ ...draft, analysisMd: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="field-label">避坑要点</label>
                    <input
                      className="input"
                      value={draft.keyTakeaway}
                      onChange={(e) => setDraft({ ...draft, keyTakeaway: e.target.value })}
                    />
                  </div>
                </>
              )}
            </div>
          ) : (
            <>
              <div className="mistake-head">
                <div style={{ minWidth: 0 }}>
                  <div className="tag-row" style={{ marginBottom: 6 }}>
                    <span className="chip chip-subject">{activeMistake.subject}</span>
                    {activeMistake.tags.map((t) => (
                      <span key={t} className="chip">
                        #{t}
                      </span>
                    ))}
                  </div>
                  <div className="detail-title">
                    <RichContent text={activeMistake.title} inline />
                  </div>
                </div>
              </div>

              <div className="detail-block">
                <div className="section-label">掌握度快捷切换</div>
                <div className="mastery-pills">
                  {MASTERY_ORDER.map((lvl) => {
                    const meta = MASTERY_META[lvl];
                    const active = activeMistake.mastery === lvl;
                    return (
                      <button
                        key={lvl}
                        className="mastery-pill"
                        style={
                          active
                            ? {
                                background: meta.bg,
                                color: meta.color,
                                borderColor: `color-mix(in srgb, ${meta.dot} 40%, transparent)`,
                              }
                            : undefined
                        }
                        onClick={() => void handleQuickMastery(activeMistake, lvl)}
                      >
                        <span
                          className="status-dot"
                          style={{ background: meta.dot }}
                        />
                        {meta.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="section-box">
                <div className="section-label">题目内容</div>
                <RichContent text={activeMistake.questionMd} />
              </div>

              {activeMistake.assetIds.length > 0 && (
                <div className="section-box">
                  <div className="section-label">原图附件（点击放大）</div>
                  <div className="asset-grid">
                    {activeMistake.assetIds.map((aid) =>
                      assetUrls[aid] ? (
                        <img
                          key={aid}
                          src={assetUrls[aid]}
                          alt="错题原图"
                          className="asset-thumb"
                          onClick={() => setZoomImg(assetUrls[aid])}
                        />
                      ) : (
                        <div key={aid} className="chip">
                          <ImageIcon size={12} /> 加载中…
                        </div>
                      )
                    )}
                  </div>
                </div>
              )}

              {activeMistake.errorCauses.length > 0 && (
                <div className="detail-block">
                  <div className="section-label">错因诊断</div>
                  <div className="tag-row">
                    {activeMistake.errorCauses.map((c) => (
                      <span key={c} className="chip chip-danger">
                        {c}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {activeMistake.studentAnswerMd && (
                <div className="section-box section-box-wrong">
                  <div className="section-label">我的原错误作答</div>
                  <RichContent text={activeMistake.studentAnswerMd} />
                </div>
              )}

              {activeMistake.correctAnswerMd && (
                <div className="section-box section-box-correct">
                  <div className="section-label">正确答案</div>
                  <RichContent text={activeMistake.correctAnswerMd} />
                </div>
              )}

              {activeMistake.analysisMd && (
                <div className="section-box">
                  <div className="section-label">结构化深度解析</div>
                  <RichContent text={activeMistake.analysisMd} />
                </div>
              )}

              {activeMistake.keyTakeaway && (
                <div className="section-box section-box-takeaway">
                  <div className="section-label">避坑要点 / 举一反三</div>
                  <RichContent text={activeMistake.keyTakeaway} />
                </div>
              )}

              <div className="detail-block">
                <div className="section-label">与 Agent 联动</div>
                <div className="row-wrap">
                  <button
                    className="btn btn-sm btn-primary"
                    onClick={() =>
                      onTriggerAgent(
                        `请用结构化深度复盘模式讲解错题「${activeMistake.title}」（ID: ${activeMistake.id}），重点拆解我的错因并总结同类题通法。`
                      )
                    }
                  >
                    <Sparkles size={12} /> 深度复盘
                  </button>
                  <button
                    className="btn btn-sm"
                    onClick={() =>
                      onTriggerAgent(
                        `请切换为【苏格拉底启发追问】模式带我重做错题「${activeMistake.title}」（ID: ${activeMistake.id}），不要直接给出完整答案，先问我第一步思路。`
                      )
                    }
                  >
                    <HelpCircle size={12} /> 苏格拉底引导
                  </button>
                  <button
                    className="btn btn-sm"
                    onClick={() =>
                      onTriggerAgent(
                        `请根据错题「${activeMistake.title}」（ID: ${activeMistake.id}）生成 3 道由易到难的变式巩固题，并调用 create_practice_set 推送到在线刷题区。`
                      )
                    }
                  >
                    出 3 道变式题
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        {zoomImg && (
          <div className="modal-backdrop" onClick={() => setZoomImg(null)}>
            <div style={{ maxWidth: "95vw", maxHeight: "92vh", position: "relative" }}>
              <button
                className="btn btn-sm"
                style={{ position: "absolute", top: 8, right: 8 }}
                onClick={() => setZoomImg(null)}
              >
                <X size={14} /> 关闭
              </button>
              <img
                src={zoomImg}
                alt="放大查看"
                style={{
                  maxWidth: "95vw",
                  maxHeight: "92vh",
                  borderRadius: 10,
                  background: "#fff",
                }}
              />
            </div>
          </div>
        )}
      </>
    );
  }

  return (
    <>
      {pendingBatches.map((batch) => (
        <div key={batch.id} className="pending-callout">
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 12.5 }}>
              <Inbox size={13} style={{ verticalAlign: "-2px", marginRight: 4 }} />
              待确认拆题：{batch.title}
            </div>
            <div className="muted" style={{ fontSize: 11.5 }}>
              共 {batch.items.length} 道待核对题目，确认后批量入库
            </div>
          </div>
          <button
            className="btn btn-sm btn-primary"
            onClick={() => onOpenBatch(batch)}
          >
            核对入库
          </button>
        </div>
      ))}

      <div className="search-row">
        <Search size={14} />
        <input
          className="input"
          placeholder="搜索题干、标题、知识点或错因…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <div className="filter-bar">
        <select
          className="select"
          value={subject}
          onChange={(e) => {
            setSubject(e.target.value);
            if (externalSubjectFilter) onClearExternalFilters();
          }}
        >
          <option value="全部">全部学科</option>
          {allSubjects.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>

        <select className="select" value={cause} onChange={(e) => setCause(e.target.value)}>
          <option value="全部">全部错因</option>
          {allCauses.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        <select className="select" value={mastery} onChange={(e) => setMastery(e.target.value)}>
          <option value="全部">全部掌握度</option>
          {MASTERY_ORDER.map((lvl) => (
            <option key={lvl} value={lvl}>
              {MASTERY_META[lvl].label}
            </option>
          ))}
        </select>

        {allTags.length > 0 && (
          <select
            className="select"
            value={tag}
            onChange={(e) => {
              setTag(e.target.value);
              if (externalTagFilter) onClearExternalFilters();
            }}
          >
            <option value="全部">全部标签</option>
            {allTags.map((t) => (
              <option key={t} value={t}>
                #{t}
              </option>
            ))}
          </select>
        )}
      </div>

      {selectedIds.length > 0 && (
        <div className="row-between" style={{ padding: "0 2px" }}>
          <span className="muted" style={{ fontSize: 11.5 }}>
            当前筛选 {filtered.length} 题 · 已选 {selectedIds.length} 题
          </span>
          <button className="btn btn-sm" onClick={onClearSelection}>
            清空勾选
          </button>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="empty-state">
          <div style={{ fontWeight: 600, marginBottom: 4 }}>暂无匹配的错题</div>
          <div style={{ fontSize: 12 }}>
            在左侧对话区直接发送错题照片、文本、LaTeX 或整份试卷 PDF，Agent 会自动识别并同步到这里。
          </div>
        </div>
      ) : (
        filtered.map((m) => {
          const checked = selectedIds.includes(m.id);
          const meta = MASTERY_META[m.mastery];
          return (
            <div
              key={m.id}
              className={`card card-hover mistake-card ${checked ? "card-selected" : ""}`}
            >
              <input
                type="checkbox"
                className="mistake-check"
                checked={checked}
                onChange={() => onToggleSelect(m.id)}
                onClick={(e) => e.stopPropagation()}
                title="勾选同步到 Agent 上下文"
              />
              <div className="mistake-content" onClick={() => onFocusChange(m.id)}>
                <div className="mistake-head">
                  <div className="mistake-title">
                    <RichContent text={m.title} inline />
                  </div>
                  <span
                    className="chip mastery-badge"
                    style={{ background: meta.bg, color: meta.color }}
                  >
                    <span className="status-dot" style={{ background: meta.dot }} />
                    {meta.label}
                  </span>
                </div>
                <RichContent text={m.questionMd} compact className="mistake-preview" />
                <div className="tag-row">
                  <span className="chip chip-subject">{m.subject}</span>
                  {m.errorCauses.slice(0, 2).map((c) => (
                    <span key={c} className="chip chip-danger">
                      {c}
                    </span>
                  ))}
                  {m.tags.slice(0, 2).map((t) => (
                    <span key={t} className="chip">
                      #{t}
                    </span>
                  ))}
                  {m.assetCount > 0 && (
                    <span className="chip">
                      <ImageIcon size={10} /> {m.assetCount}
                    </span>
                  )}
                </div>
              </div>
            </div>
          );
        })
      )}
    </>
  );
};
