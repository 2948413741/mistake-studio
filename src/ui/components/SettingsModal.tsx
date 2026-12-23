import React, { useState } from "react";
import { RefreshCw, Save, X } from "lucide-react";
import { callAppTool } from "../lib/mcp-bridge";
import type { Settings } from "../types";

interface SettingsModalProps {
  settings: Settings;
  onClose: () => void;
  onSaved: (message: string) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  onClose,
  onSaved,
}) => {
  const [vaultDir, setVaultDir] = useState(settings.markdownVaultDir);
  const [autoSync, setAutoSync] = useState(settings.autoSyncMarkdown);
  const [subjectsText, setSubjectsText] = useState(settings.subjects.join(", "));
  const [causesText, setCausesText] = useState(settings.errorCausePresets.join(", "));
  const [tutorMode, setTutorMode] = useState<"structured" | "socratic">(
    settings.tutorModeDefault
  );
  const [busy, setBusy] = useState(false);

  const parseList = (raw: string) =>
    raw
      .split(/[,，]/)
      .map((v) => v.trim())
      .filter(Boolean);

  const handleSave = async () => {
    setBusy(true);
    try {
      await callAppTool("ui_update_settings", {
        markdownVaultDir: vaultDir.trim() || "~/MistakeBook",
        autoSyncMarkdown: autoSync,
        subjects: parseList(subjectsText),
        errorCausePresets: parseList(causesText),
        tutorModeDefault: tutorMode,
      });
      onSaved("设置已保存");
    } catch (err) {
      onSaved(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSyncVault = async () => {
    setBusy(true);
    try {
      await callAppTool("ui_update_settings", {
        markdownVaultDir: vaultDir.trim() || "~/MistakeBook",
        autoSyncMarkdown: autoSync,
      });
      const res = await callAppTool<{
        vaultDir: string;
        mistakeCount: number;
        compendiumPath?: string;
      }>("ui_sync_vault", { includeCompendium: true });
      onSaved(
        `已完成全量同步：${res.mistakeCount} 道错题 → ${res.vaultDir}`
      );
    } catch (err) {
      onSaved(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>插件设置 · 存储与自定义标签</span>
          <button className="btn btn-icon" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div>
            <label className="field-label">Markdown 错题本镜像目录（兼容 Obsidian）</label>
            <input
              className="input mono"
              value={vaultDir}
              onChange={(e) => setVaultDir(e.target.value)}
            />
          </div>

          <label className="row-wrap" style={{ cursor: "pointer" }}>
            <input
              type="checkbox"
              className="mistake-check"
              style={{ marginTop: 0 }}
              checked={autoSync}
              onChange={(e) => setAutoSync(e.target.checked)}
            />
            <span>增删改错题或练习更新掌握度时，自动镜像同步独立 .md 与配图</span>
          </label>

          <div>
            <label className="field-label">自定义学科列表（逗号分隔）</label>
            <input
              className="input"
              value={subjectsText}
              onChange={(e) => setSubjectsText(e.target.value)}
            />
          </div>

          <div>
            <label className="field-label">错因标签预设（逗号分隔）</label>
            <input
              className="input"
              value={causesText}
              onChange={(e) => setCausesText(e.target.value)}
            />
          </div>

          <div>
            <label className="field-label">默认辅导风格</label>
            <select
              className="select"
              value={tutorMode}
              onChange={(e) =>
                setTutorMode(e.target.value === "socratic" ? "socratic" : "structured")
              }
            >
              <option value="structured">结构化深度解析（入库推荐）</option>
              <option value="socratic">苏格拉底启发追问（复习推荐）</option>
            </select>
          </div>

          <div className="card" style={{ background: "var(--ms-surface-muted)" }}>
            <div className="row-between">
              <div style={{ fontSize: 12 }}>
                <div style={{ fontWeight: 600 }}>手动全量同步 / 导出汇总册</div>
                <div className="muted">将 SQLite 全量写入 Markdown 目录并生成 README 索引与汇总册</div>
              </div>
              <button
                className="btn btn-sm"
                disabled={busy}
                onClick={() => void handleSyncVault()}
              >
                <RefreshCw size={12} /> 立即同步
              </button>
            </div>
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn" disabled={busy} onClick={onClose}>
            取消
          </button>
          <button
            className="btn btn-primary"
            disabled={busy}
            onClick={() => void handleSave()}
          >
            <Save size={13} /> 保存设置
          </button>
        </div>
      </div>
    </div>
  );
};
