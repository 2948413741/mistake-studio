import React, { useMemo } from "react";
import {
  renderInlineMarkdownToSafeHtml,
  renderMarkdownToSafeHtml,
} from "../lib/markdown";

interface RichContentProps {
  text: string;
  className?: string;
  compact?: boolean;
  inline?: boolean;
}

export const RichContent: React.FC<RichContentProps> = ({
  text,
  className = "",
  compact = false,
  inline = false,
}) => {
  const html = useMemo(() => {
    if (inline) return renderInlineMarkdownToSafeHtml(text);
    return renderMarkdownToSafeHtml(text, { compact });
  }, [text, compact, inline]);

  if (inline) {
    return (
      <span
        className={`rich-content rich-inline ${className}`.trim()}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }

  return (
    <div
      className={`rich-content ${compact ? "rich-compact" : ""} ${className}`.trim()}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};
