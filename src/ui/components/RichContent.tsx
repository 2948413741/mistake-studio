import React, { useMemo } from "react";
import katex from "katex";
import hljs from "highlight.js/lib/common";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderLatex(expr: string, displayMode: boolean): string {
  try {
    return katex.renderToString(expr.trim(), {
      displayMode,
      throwOnError: false,
      strict: "ignore",
      trust: false,
    });
  } catch {
    return escapeHtml(expr);
  }
}

function renderInline(raw: string): string {
  const placeholders: string[] = [];
  const stash = (html: string): string => {
    const token = `@@MS_TOK_${placeholders.length}@@`;
    placeholders.push(html);
    return token;
  };

  let s = raw;
  // Inline code first so $ inside backticks stays literal
  s = s.replace(/`([^`]+)`/g, (_m, code: string) => stash(`<code>${escapeHtml(code)}</code>`));
  // Display math inside line: $$...$$ and \[...\]
  s = s.replace(/\$\$([\s\S]+?)\$\$/g, (_m, tex: string) =>
    stash(`<div class="katex-display-wrap">${renderLatex(tex, true)}</div>`)
  );
  s = s.replace(/\\\[([\s\S]+?)\\\]/g, (_m, tex: string) =>
    stash(`<div class="katex-display-wrap">${renderLatex(tex, true)}</div>`)
  );
  // Inline math: \(...\) and $...$
  s = s.replace(/\\\(([\s\S]+?)\\\)/g, (_m, tex: string) => stash(renderLatex(tex, false)));
  s = s.replace(/(^|[^\\])\$([^\s$](?:[^$]*?[^\s$])?)\$/g, (_m, pre: string, tex: string) =>
    `${pre}${stash(renderLatex(tex, false))}`
  );

  s = escapeHtml(s);
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/\*([^*]+)\*/g, "<em>$1</em>");

  return s.replace(/@@MS_TOK_(\d+)@@/g, (_m, idx: string) => placeholders[Number(idx)] ?? "");
}

function markdownToSafeHtml(md: string): string {
  if (!md) return "";
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Fenced code block
    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim();
      const buf: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        buf.push(lines[i]);
        i += 1;
      }
      i += 1;
      const codeText = buf.join("\n");
      let highlighted: string;
      try {
        highlighted =
          lang && hljs.getLanguage(lang)
            ? hljs.highlight(codeText, { language: lang }).value
            : hljs.highlightAuto(codeText).value;
      } catch {
        highlighted = escapeHtml(codeText);
      }
      out.push(`<pre><code class="hljs">${highlighted}</code></pre>`);
      continue;
    }

    // Multi-line display math block $$ ... $$ or \[ ... \]
    if (trimmed === "$$" || trimmed === "\\[") {
      const close = trimmed === "$$" ? "$$" : "\\]";
      const buf: string[] = [];
      i += 1;
      while (i < lines.length && lines[i].trim() !== close) {
        buf.push(lines[i]);
        i += 1;
      }
      i += 1;
      out.push(`<div class="katex-display-wrap">${renderLatex(buf.join("\n"), true)}</div>`);
      continue;
    }

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Headings
    const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      const lvl = hMatch[1].length;
      out.push(`<h${lvl}>${renderInline(hMatch[2])}</h${lvl}>`);
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith("> ")) {
      const buf: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith("> ")) {
        buf.push(lines[i].trim().slice(2));
        i += 1;
      }
      out.push(`<blockquote>${buf.map((l) => `<p>${renderInline(l)}</p>`).join("")}</blockquote>`);
      continue;
    }

    // Unordered list
    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(`<li>${renderInline(lines[i].trim().replace(/^[-*]\s+/, ""))}</li>`);
        i += 1;
      }
      out.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(`<li>${renderInline(lines[i].trim().replace(/^\d+\.\s+/, ""))}</li>`);
        i += 1;
      }
      out.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    out.push(`<p>${renderInline(trimmed)}</p>`);
    i += 1;
  }

  return out.join("\n");
}

interface RichContentProps {
  text: string;
  className?: string;
}

export const RichContent: React.FC<RichContentProps> = ({ text, className = "" }) => {
  const html = useMemo(() => markdownToSafeHtml(text), [text]);
  return (
    <div
      className={`rich-content ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};
