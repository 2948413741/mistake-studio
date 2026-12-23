import { describe, expect, it } from "vitest";
import {
  renderInlineMarkdownToSafeHtml,
  renderMarkdownToSafeHtml,
  stripMarkdownToPlainPreview,
} from "../src/ui/lib/markdown.js";

describe("Markdown + KaTeX + highlight.js renderer", () => {
  it("renders GFM tables, headings, bold/italic/strike, line breaks, and links", () => {
    const md = [
      "## 题目总结",
      "",
      "第一行\n第二行 **加粗** *斜体* ~~删除~~",
      "",
      "| 条件 | 结论 |",
      "| --- | --- |",
      "| $x > 0$ | 单调递增 |",
      "",
      "[参考资料](https://example.com)",
    ].join("\n");

    const html = renderMarkdownToSafeHtml(md);
    expect(html).toContain("<h2>题目总结</h2>");
    expect(html).toContain("<br");
    expect(html).toContain("<strong>加粗</strong>");
    expect(html).toContain("<em>斜体</em>");
    expect(html).toContain("<del>删除</del>");
    expect(html).toContain('<div class="ms-table-wrap"><table>');
    expect(html).toContain("class=\"katex\"");
    expect(html).toContain('target="_blank"');
    expect(html).not.toContain("| --- |");
    expect(html).not.toContain("**");
    expect(html).not.toContain("~~");
  });

  it("renders single-line and multi-line LaTeX (including spaces inside $...$) with zero raw delimiters", () => {
    const md = [
      "设 $ x + 1 = \\frac{1}{2} $，且 \\( y = z^2 \\)。",
      "",
      "$$\\begin{cases} a + b = 1 \\\\ a - b = 3 \\end{cases}$$",
      "",
      "\\[",
      "E = mc^2",
      "\\]",
    ].join("\n");

    const html = renderMarkdownToSafeHtml(md);
    expect(html).toContain('class="katex"');
    expect(html).toContain('class="katex-display-wrap"');
    expect(html).not.toContain("$$");
    expect(html).not.toContain("\\[");
    expect(html).not.toContain("\\(");
    expect(html).not.toContain("MSPLACEHOLDER");
    const visibleOnly = html.replace(/<annotation[^>]*>[\s\S]*?<\/annotation>/g, "");
    expect(visibleOnly).not.toContain("\\frac");
  });

  it("protects code blocks and inline code from math parsing and escapes unsafe HTML", () => {
    const md = [
      "价格是 \\$100，变量 `$HOME`。",
      "",
      "```ts",
      "const msg = '<script>alert(1)</script>';",
      "const price = '$a + $b';",
      "```",
      "",
      '<script>alert("xss")</script>',
      "[bad](javascript:alert(1))",
    ].join("\n");

    const html = renderMarkdownToSafeHtml(md);
    expect(html).toContain("<code>$HOME</code>");
    expect(html).toContain('<pre class="ms-code-block"><code class="hljs">');
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("javascript:");
  });

  it("supports compact card previews and inline rendering without giant headings", () => {
    const md = "# 大标题\n\n$$\nx^2 + y^2 = r^2\n$$";
    const compactHtml = renderMarkdownToSafeHtml(md, { compact: true });
    expect(compactHtml).not.toContain("<h1");
    expect(compactHtml).not.toContain("katex-display-wrap");
    expect(compactHtml).toContain("katex-inline-wrap");
    expect(compactHtml).toContain("<strong>大标题</strong>");

    const inlineHtml = renderInlineMarkdownToSafeHtml("函数 $f(x)=x^2$ 的**最值**");
    expect(inlineHtml).toContain("katex");
    expect(inlineHtml).toContain("<strong>最值</strong>");
    expect(inlineHtml).not.toContain("<p>");

    const plain = stripMarkdownToPlainPreview("### **已知** $f(x)=x^2$，求最值");
    expect(plain).not.toContain("#");
    expect(plain).not.toContain("**");
    expect(plain).not.toContain("$");
    expect(plain).toContain("已知");
  });
});
