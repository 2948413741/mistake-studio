import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";
import type { BoardNavigationIntent, MistakeItem } from "../types";

export interface BridgeHandlers {
  onIntent: (intent: BoardNavigationIntent, shouldRefresh: boolean) => void;
  onStatusChange?: (connected: boolean) => void;
}

let appInstance: App | null = null;
let isConnected = false;

function detectFallbackTheme(): "light" | "dark" {
  if (typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches) {
    return "dark";
  }
  return "light";
}

function applyHostContext(ctx: ReturnType<App["getHostContext"]> | undefined) {
  if (!ctx) {
    applyDocumentTheme(detectFallbackTheme());
    return;
  }
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
  if (ctx.styles?.css?.fonts) {
    applyHostFonts(ctx.styles.css.fonts);
  }
}

export async function connectMcpBridge(handlers: BridgeHandlers): Promise<boolean> {
  if (appInstance && isConnected) {
    return true;
  }

  // Fallback gracefully if opened standalone outside an MCP Apps iframe host
  if (typeof window === "undefined" || window.parent === window) {
    applyDocumentTheme(detectFallbackTheme());
    handlers.onStatusChange?.(false);
    return false;
  }

  const app = new App({ name: "Mistake Studio", version: "1.0.0" });

  // Register ALL notification handlers BEFORE calling app.connect()
  app.onhostcontextchanged = (ctx) => {
    applyHostContext(ctx);
  };

  app.ontoolinput = (params) => {
    const args = (params?.arguments ?? {}) as BoardNavigationIntent;
    if (args && Object.keys(args).length > 0) {
      handlers.onIntent(args, false);
    }
  };

  app.ontoolresult = (result) => {
    const sc = result?.structuredContent as
      | { intent?: BoardNavigationIntent; revision?: number }
      | undefined;
    handlers.onIntent(sc?.intent ?? {}, true);
  };

  try {
    await app.connect();
    appInstance = app;
    isConnected = true;
    applyHostContext(app.getHostContext());
    handlers.onStatusChange?.(true);
    return true;
  } catch (err) {
    console.warn("[mistake-studio-ui] Host bridge unavailable:", err);
    applyDocumentTheme(detectFallbackTheme());
    handlers.onStatusChange?.(false);
    return false;
  }
}

export function isBridgeConnected(): boolean {
  return isConnected && appInstance !== null;
}

export async function callAppTool<T = Record<string, unknown>>(
  name: string,
  args: Record<string, unknown> = {}
): Promise<T> {
  if (!appInstance || !isConnected) {
    throw new Error("未连接到 Antigravity MCP 宿主环境");
  }
  const result = await appInstance.callServerTool({
    name,
    arguments: args,
  });
  if (result.isError) {
    const msg =
      result.content
        ?.map((c) => ("text" in c ? c.text : ""))
        .join(" ")
        .trim() || `工具调用失败：${name}`;
    throw new Error(msg);
  }
  return (result.structuredContent ?? {}) as T;
}

export async function syncSelectedMistakesContext(
  selected: MistakeItem[]
): Promise<boolean> {
  if (!appInstance || !isConnected) return false;
  const caps = appInstance.getHostCapabilities();
  if (!caps?.updateModelContext) return false;

  if (selected.length === 0) {
    await appInstance.updateModelContext({
      content: [
        {
          type: "text",
          text: "[Mistake Studio 看板上下文] 当前未勾选任何错题。",
        },
      ],
    });
    return true;
  }

  const lines = [
    `[Mistake Studio 看板上下文] 用户当前在侧边栏选中了 ${selected.length} 道错题：`,
    ...selected.map(
      (m, i) =>
        `${i + 1}. ID=${m.id} | 学科=${m.subject} | 标题=「${m.title}」 | 掌握度=${m.masteryLabel} | 错因=${m.errorCauses.join("、") || "未标注"} | 标签=${m.tags.join("、") || "未标注"}\n   题干摘要：${m.questionMd.slice(0, 260).replace(/\n/g, " ")}`
    ),
    "当用户直接说“讲讲这几道”“帮我出变式题”或“用苏格拉底模式带我做”时，请先调用 get_mistake_detail 读取完整内容再展开讲解。",
  ];

  await appInstance.updateModelContext({
    content: [{ type: "text", text: lines.join("\n") }],
  });
  return true;
}

export async function sendPromptToAgent(
  prompt: string
): Promise<{ sent: boolean; copied: boolean }> {
  if (appInstance && isConnected && appInstance.getHostCapabilities()?.message) {
    try {
      const res = await appInstance.sendMessage({
        role: "user",
        content: [{ type: "text", text: prompt }],
      });
      if (!res?.isError) {
        return { sent: true, copied: false };
      }
    } catch (err) {
      console.warn("[mistake-studio-ui] sendMessage failed:", err);
    }
  }

  // Graceful fallback: copy prompt to clipboard so user can paste into chat
  try {
    await navigator.clipboard.writeText(prompt);
    return { sent: false, copied: true };
  } catch {
    return { sent: false, copied: false };
  }
}
