import hljs from "highlight.js/lib/common";
import katex from "katex";
import { Marked } from "marked";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderLatex(expr: string, displayMode: boolean): string {
  const cleaned = expr.trim();
  if (!cleaned) return "";
  try {
    return katex.renderToString(cleaned, {
      displayMode,
      throwOnError: false,
      strict: "ignore",
      trust: false,
    });
  } catch {
    return escapeHtml(cleaned);
  }
}

function isLikelyCurrencyRange(inner: string): boolean {
  const trimmed = inner.trim();
  if (!trimmed) return true;
  // Pure prose between two dollar prices like "$50 和另一个 $100"
  if (/^\d+(?:\.\d+)?\s+[^\\=^_{}+*/<>|()[\]a-zA-Z]*[，。、；：！？和或到至与]/.test(trimmed)) {
    return true;
  }
  return false;
}

function isSafeHref(href: string | null | undefined): boolean {
  if (!href) return false;
  const trimmed = href.trim();
  try {
    const parsed = new URL(trimmed, "https://example.invalid");
    return (
      parsed.protocol === "https:" ||
      parsed.protocol === "http:" ||
      parsed.protocol === "mailto:"
    );
  } catch {
    return false;
  }
}

interface StashEntry {
  html: string;
  isBlock: boolean;
}

function createMarkdownInstance(compact: boolean): Marked {
  const instance = new Marked({ gfm: true, breaks: true });
  instance.use({
    renderer: {
      html({ text }) {
        return escapeHtml(text);
      },
      link({ href, title, tokens }) {
        const inner = this.parser.parseInline(tokens);
        if (!isSafeHref(href)) return inner;
        const safeHref = escapeHtml(href ?? "");
        const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
        return `<a href="${safeHref}"${titleAttr} target="_blank" rel="noopener noreferrer">${inner}</a>`;
      },
      table(token) {
        const headerCells = token.header
          .map((cell) => {
            const align = cell.align ? ` style="text-align:${cell.align}"` : "";
            return `<th${align}>${this.parser.parseInline(cell.tokens)}</th>`;
          })
          .join("");
        const bodyRows = token.rows
          .map((row) => {
            const tds = row
              .map((cell) => {
                const align = cell.align ? ` style="text-align:${cell.align}"` : "";
                return `<td${align}>${this.parser.parseInline(cell.tokens)}</td>`;
              })
              .join("");
            return `<tr>${tds}</tr>`;
          })
          .join("");
        return `<div class="ms-table-wrap"><table><thead><tr>${headerCells}</tr></thead><tbody>${bodyRows}</tbody></table></div>\n`;
      },
      heading({ tokens, depth }) {
        const inner = this.parser.parseInline(tokens);
        if (compact) {
          return `<p class="ms-compact-heading"><strong>${inner}</strong></p>\n`;
        }
        const safeDepth = Math.max(1, Math.min(6, depth));
        return `<h${safeDepth}>${inner}</h${safeDepth}>\n`;
      },
    },
  });
  return instance;
}

const fullMarked = createMarkdownInstance(false);
const compactMarked = createMarkdownInstance(true);

function protectCodeAndMath(
  raw: string,
  options: { compact: boolean; allowBlocks: boolean }
): { text: string; stash: StashEntry[] } {
  const stash: StashEntry[] = [];
  const put = (html: string, isBlock = false): string => {
    const token = `MSPLACEHOLDER${stash.length}X`;
    stash.push({ html, isBlock });
    return token;
  };

  let s = raw.replace(/\r\n/g, "\n");

  // 1. Fenced code blocks
  if (options.allowBlocks) {
    s = s.replace(
      /(^|\n)(`{3,}|~{3,})([^\n`]*)\n([\s\S]*?)\n\2[ \t]*(?=\n|$)/g,
      (_m, lead: string, _fence: string, info: string, code: string) => {
        const lang = info.trim().split(/\s+/)[0] ?? "";
        let highlighted: string;
        try {
          highlighted =
            lang && hljs.getLanguage(lang)
              ? hljs.highlight(code, { language: lang }).value
              : hljs.highlightAuto(code).value;
        } catch {
          highlighted = escapeHtml(code);
        }
        const html = `<pre class="ms-code-block"><code class="hljs">${highlighted}</code></pre>`;
        return `${lead}\n\n${put(html, true)}\n\n`;
      }
    );
  }

  // 2. Inline code spans (double backtick then single backtick)
  s = s.replace(/``([^\n]+?)``/g, (_m, code: string) =>
    put(`<code>${escapeHtml(code.trim())}</code>`)
  );
  s = s.replace(/`([^`\n]+)`/g, (_m, code: string) =>
    put(`<code>${escapeHtml(code)}</code>`)
  );

  // 3. Display math: $$...$$ and \[...\]
  const renderDisplay = (tex: string): string => {
    if (options.compact || !options.allowBlocks) {
      return put(`<span class="katex-inline-wrap">${renderLatex(tex, false)}</span>`, false);
    }
    return `\n\n${put(`<div class="katex-display-wrap">${renderLatex(tex, true)}</div>`, true)}\n\n`;
  };

  s = s.replace(/\$\$([\s\S]+?)\$\$/g, (_m, tex: string) => renderDisplay(tex));
  s = s.replace(/\\\[([\s\S]+?)\\\]/g, (_m, tex: string) => renderDisplay(tex));

  // 4. Inline math: \(...\) and $...$ (including LLM-style "$ x + 1 $")
  s = s.replace(/\\\(([\s\S]+?)\\\)/g, (_m, tex: string) =>
    put(`<span class="katex-inline-wrap">${renderLatex(tex, false)}</span>`, false)
  );
  s = s.replace(
    /(?<!\\)\$(?!\$)((?:\\\$|[^$\n])+?)(?<!\\)\$/g,
    (match, inner: string) => {
      if (isLikelyCurrencyRange(inner)) return match;
      return put(`<span class="katex-inline-wrap">${renderLatex(inner, false)}</span>`, false);
    }
  );

  // 5. Escaped literal dollar sign
  s = s.replace(/\\\$/g, () => put("$", false));

  return { text: s, stash };
}

function restorePlaceholders(html: string, stash: StashEntry[]): string {
  let out = html.replace(
    /<p>\s*(MSPLACEHOLDER(\d+)X)\s*<\/p>/g,
    (match, _tok: string, idxStr: string) => {
      const entry = stash[Number(idxStr)];
      if (entry?.isBlock) return entry.html;
      return match;
    }
  );
  out = out.replace(/MSPLACEHOLDER(\d+)X/g, (_m, idxStr: string) => {
    const entry = stash[Number(idxStr)];
    return entry ? entry.html : "";
  });
  return out;
}

export function renderMarkdownToSafeHtml(
  md: string,
  options: { compact?: boolean } = {}
): string {
  if (!md) return "";
  const compact = Boolean(options.compact);
  const { text, stash } = protectCodeAndMath(md, { compact, allowBlocks: true });
  const parser = compact ? compactMarked : fullMarked;
  const parsed = parser.parse(text, { async: false });
  return restorePlaceholders(typeof parsed === "string" ? parsed : "", stash);
}

export function renderInlineMarkdownToSafeHtml(text: string): string {
  if (!text) return "";
  const { text: protectedText, stash } = protectCodeAndMath(text, {
    compact: true,
    allowBlocks: false,
  });
  const parsed = compactMarked.parseInline(protectedText, { async: false });
  return restorePlaceholders(typeof parsed === "string" ? parsed : "", stash);
}

export function stripMarkdownToPlainPreview(md: string, maxLen = 140): string {
  if (!md) return "";
  const plain = md
    .replace(/\r\n/g, "\n")
    .replace(/```[\s\S]*?```/g, " [代码] ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\$\$([\s\S]+?)\$\$/g, " $1 ")
    .replace(/\\\[([\s\S]+?)\\\]/g, " $1 ")
    .replace(/\\\(([\s\S]+?)\\\)/g, " $1 ")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^\s*#{1,6}\s+/gm, "")
    .replace(/^\s*>\s*/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\|?[\s:-]+\|[\s|:-]*$/gm, " ")
    .replace(/\|/g, " ")
    .replace(/(\*\*|__|\*|_|~~)/g, "")
    .replace(/\$/g, "")
    .replace(/\\([a-zA-Z]+|[()[\]{}])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > maxLen ? `${plain.slice(0, maxLen).trim()}…` : plain;
}
