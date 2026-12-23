import React, { useEffect, useState } from "react";
import { Check, Edit3, Eye, Image as ImageIcon, Trash2, X } from "lucide-react";
import { callAppTool } from "../lib/mcp-bridge";
import type { PendingBatch, PendingItem, Settings } from "../types";
import { RichContent } from "./RichContent";

interface PendingBatchModalProps {
  batch: PendingBatch;
  settings: Settings;
  onClose: () => void;
  onCommitted: (message: string) => void;
}

export const PendingBatchModal: React.FC<PendingBatchModalProps> = ({
  batch,
  settings,
  onClose,
  onCommitted,
}) => {
  const [items, setItems] = useState<PendingItem[]>(batch.items);
  const [title, setTitle] = useState(batch.title);
  const [editingIds, setEditingIds] = useState<Record<string, boolean>>({});
  const [assetUrls, setAssetUrls] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setItems(batch.items);
    setTitle(batch.title);
    setEditingIds({});
  }, [batch.id, batch.items, batch.title]);

  useEffect(() => {
    let active = true;
    const allAssetIds = Array.from(
      new Set(items.flatMap((it) => it.assetIds || []))
    );
    allAssetIds.forEach((aid) => {
      if (assetUrls[aid]) return;
      callAppTool<{ dataUri?: string }>("ui_get_asset_data", { assetId: aid })
        .then((res) => {
          if (active && res.dataUri) {
            setAssetUrls((prev) => ({ ...prev, [aid]: res.dataUri! }));
          }
        })
        .catch(() => {});
    });
    return () => {
      active = false;
    };
  }, [items, assetUrls]);

  const persistDraft = async (nextItems: PendingItem[], nextTitle = title) => {
    setItems(nextItems);
    try {
      await callAppTool("ui_update_pending_batch", {
        batchId: batch.id,
        title: nextTitle,
        items: nextItems,
      });
    } catch {
      // Ignore transient draft errors; final confirm saves selection explicitly
    }
  };

  const patchItem = (itemId: string, patch: Partial<PendingItem>) => {
    const next = items.map((it) => (it.id === itemId ? { ...it, ...patch } : it));
    void persistDraft(next);
  };

  const removeItem = (itemId: string) => {
    const next = items.filter((it) => it.id !== itemId);
    void persistDraft(next);
  };

  const toggleEdit = (itemId: string) => {
    setEditingIds((prev) => ({ ...prev, [itemId]: !prev[itemId] }));
  };

  const selectedIds = items.filter((i) => i.selected).map((i) => i.id);

  const handleConfirm = async () => {
    if (selectedIds.length === 0) return;
    setBusy(true);
    try {
      await callAppTool("ui_update_pending_batch", {
        batchId: batch.id,
        title,
        items,
      });
      const res = await callAppTool<{ createdCount: number }>("ui_confirm_pending_batch", {
        batchId: batch.id,
        itemIds: selectedIds,
      });
      onCommitted(`已批量确认入库 ${res.createdCount} 道错题`);
    } catch (err) {
      onCommitted(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDiscard = async () => {
    setBusy(true);
    try {
      await callAppTool("ui_discard_pending_batch", { batchId: batch.id });
      onCommitted("已丢弃该待确认批次");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>待确认拆题队列（{selectedIds.length}/{items.length} 已选）</span>
          <button className="btn btn-icon" onClick={onClose} title="关闭">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div>
            <label className="field-label">批次名称</label>
            <input
              className="input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() => void persistDraft(items, title)}
            />
          </div>

          {items.map((item, idx) => {
            const isEditing = Boolean(editingIds[item.id]);
            return (
              <div
                key={item.id}
                className={`card ${item.selected ? "card-selected" : ""}`}
              >
                <div className="row-between" style={{ marginBottom: 8 }}>
                  <label className="row-wrap" style={{ cursor: "pointer", fontWeight: 600 }}>
                    <input
                      type="checkbox"
                      className="mistake-check"
                      style={{ marginTop: 0 }}
                      checked={item.selected}
                      onChange={(e) => patchItem(item.id, { selected: e.target.checked })}
                    />
                    <span>第 {idx + 1} 题</span>
                    {!isEditing && (
                      <span className="chip chip-subject">{item.subject}</span>
                    )}
                  </label>
                  <div className="row-wrap">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => toggleEdit(item.id)}
                      title={isEditing ? "切换为渲染预览" : "编辑源码与标签"}
                    >
                      {isEditing ? (
                        <>
                          <Eye size={12} /> 预览
                        </>
                      ) : (
                        <>
                          <Edit3 size={12} /> 编辑
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      className="btn btn-icon"
                      title="移出本批次"
                      onClick={() => removeItem(item.id)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                {isEditing ? (
                  <div className="form-grid">
                    <div className="row-wrap" style={{ flexWrap: "nowrap" }}>
                      <input
                        className="input"
                        style={{ flex: 2 }}
                        placeholder="题目标题"
                        value={item.title}
                        onChange={(e) => patchItem(item.id, { title: e.target.value })}
                      />
                      <select
                        className="select"
                        style={{ flex: 1 }}
                        value={item.subject}
                        onChange={(e) => patchItem(item.id, { subject: e.target.value })}
                      >
                        {Array.from(new Set([...settings.subjects, item.subject])).map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </div>

                    <textarea
                      className="textarea"
                      placeholder="题干（Markdown / LaTeX）"
                      value={item.questionMd}
                      onChange={(e) => patchItem(item.id, { questionMd: e.target.value })}
                    />

                    <div className="row-wrap" style={{ flexWrap: "nowrap" }}>
                      <input
                        className="input"
                        placeholder="知识点标签（逗号分隔）"
                        value={item.tags.join(", ")}
                        onChange={(e) =>
                          patchItem(item.id, {
                            tags: e.target.value
                              .split(/[,，]/)
                              .map((v) => v.trim())
                              .filter(Boolean),
                          })
                        }
                      />
                      <input
                        className="input"
                        placeholder="错因标签（逗号分隔）"
                        value={item.errorCauses.join(", ")}
                        onChange={(e) =>
                          patchItem(item.id, {
                            errorCauses: e.target.value
                              .split(/[,，]/)
                              .map((v) => v.trim())
                              .filter(Boolean),
                          })
                        }
                      />
                    </div>
                  </div>
                ) : (
                  <div className="form-grid">
                    <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                      <RichContent text={item.title || "（未命名题目）"} inline />
                    </div>
                    <div className="section-box">
                      <RichContent text={item.questionMd || "（暂无题干）"} />
                    </div>
                    {(item.errorCauses.length > 0 || item.tags.length > 0) && (
                      <div className="tag-row">
                        {item.errorCauses.map((c) => (
                          <span key={c} className="chip chip-danger">
                            {c}
                          </span>
                        ))}
                        {item.tags.map((t) => (
                          <span key={t} className="chip">
                            #{t}
                          </span>
                        ))}
                      </div>
                    )}
                    {item.correctAnswerMd && (
                      <div className="section-box section-box-correct">
                        <div className="section-label">参考答案</div>
                        <RichContent text={item.correctAnswerMd} />
                      </div>
                    )}
                    {item.analysisMd && (
                      <div className="section-box">
                        <div className="section-label">解析预览</div>
                        <RichContent text={item.analysisMd} compact />
                      </div>
                    )}
                  </div>
                )}

                {item.assetIds.length > 0 && (
                  <div className="asset-grid" style={{ marginTop: 8 }}>
                    {item.assetIds.map((aid) =>
                      assetUrls[aid] ? (
                        <img
                          key={aid}
                          src={assetUrls[aid]}
                          alt="裁切配图"
                          className="asset-thumb"
                        />
                      ) : (
                        <div key={aid} className="chip">
                          <ImageIcon size={12} /> {aid}
                        </div>
                      )
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="modal-footer" style={{ justifyContent: "space-between" }}>
          <button className="btn btn-danger" disabled={busy} onClick={handleDiscard}>
            丢弃批次
          </button>
          <div className="row-wrap">
            <button className="btn" disabled={busy} onClick={onClose}>
              稍后处理
            </button>
            <button
              className="btn btn-primary"
              disabled={busy || selectedIds.length === 0}
              onClick={handleConfirm}
            >
              <Check size={14} /> 确认批量入库 ({selectedIds.length})
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
