// src/lib/editor/markdownPaste.ts
//
// Pasting plain text into the editor:
//   * Markdown (from notes apps, READMEs, chat assistants) becomes real formatting:
//     headings, bold / italic / strike / inline code, links, images, bullet, numbered
//     and task lists, quotes, rules, tables and fenced code blocks.
//   * Text that is clearly source code (no fences) becomes one code block.
// Everything is escaped first: pasted text can never inject HTML. The editor's own
// schema (and the API's sanitizer) still decide what is kept.
import { normalizeLanguage } from "./codeLanguages";

const escapeHtml = (raw: string): string =>
  raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** Only these links survive a paste (the API allows the same). */
const isSafeUrl = (url: string, imagesOnly: boolean): boolean => {
  if (imagesOnly) return /^https:\/\/\S+$/i.test(url);
  return /^(https?:\/\/|mailto:)\S+$/i.test(url);
};

/** Bold, italic, strike, inline code, links and images inside one line. */
const formatInline = (line: string): string => {
  // Inline code first, swapped for placeholders so nothing inside it is formatted.
  const codeSpans: string[] = [];
  let text = line.replace(/`([^`\n]+)`/g, (_m, code: string) => {
    codeSpans.push(`<code>${escapeHtml(code)}</code>`);
    return `\u0000${codeSpans.length - 1}\u0000`;
  });

  text = escapeHtml(text);

  // Images ![alt](https://...), then links [text](url). URLs were escaped with the
  // rest, which is what an attribute needs.
  text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (match, alt: string, url: string) => {
    const rawUrl = url.replace(/&amp;/g, "&");
    if (!isSafeUrl(rawUrl, true)) return match;
    return `<img src="${url}" alt="${alt}">`;
  });
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, label: string, url: string) => {
    const rawUrl = url.replace(/&amp;/g, "&");
    if (!isSafeUrl(rawUrl, false)) return match;
    return `<a href="${url}">${label}</a>`;
  });

  text = text
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^\w])__([^_\n]+)__(?=[^\w]|$)/g, "$1<strong>$2</strong>")
    .replace(/~~([^~\n]+)~~/g, "<s>$1</s>")
    .replace(/(^|[^*\w])\*([^*\s][^*\n]*?)\*(?!\*)/g, "$1<em>$2</em>")
    // _italic_ only as a whole word, so snake_case names stay as they are.
    .replace(/(^|[^\w])_([^_\s][^_\n]*?)_(?=[^\w]|$)/g, "$1<em>$2</em>");

  return text.replace(/\u0000(\d+)\u0000/g, (_m, index: string) => codeSpans[Number(index)] ?? "");
};

const splitTableRow = (line: string): string[] => {
  let row = line.trim();
  if (row.startsWith("|")) row = row.slice(1);
  if (row.endsWith("|")) row = row.slice(0, -1);
  return row.split("|").map((cell) => cell.trim());
};

const isTableSeparator = (line: string): boolean =>
  /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line);

/** Does the text use enough Markdown to be worth converting? */
export const looksLikeMarkdown = (text: string): boolean =>
  /(^|\n)#{1,6}\s+\S|(^|\n)\s*```|(^|\n)\s*[-*+]\s+\S|(^|\n)\s*\d+[.)]\s+\S|(^|\n)>\s?\S|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\(https?:\/\/[^)\s]+\)|(^|\n)\s*\|.+\|\s*\n\s*\|?\s*:?-{3,}/.test(
    text,
  );

/** Markdown as editor HTML, or null when the text isn't Markdown. */
export const markdownToHtml = (text: string): string | null => {
  if (!looksLikeMarkdown(text)) return null;

  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const html: string[] = [];
  let listType: "ul" | "ol" | "task" | null = null;
  let paragraph: string[] = [];

  const closeParagraph = () => {
    if (paragraph.length > 0) {
      html.push(`<p>${paragraph.join("<br>")}</p>`);
      paragraph = [];
    }
  };
  const closeList = () => {
    if (listType === "task") html.push("</ul>");
    else if (listType) html.push(`</${listType}>`);
    listType = null;
  };
  const closeBlocks = () => {
    closeParagraph();
    closeList();
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";

    // Fenced code block: everything up to the closing fence, untouched.
    const fence = line.match(/^\s*(```|~~~)\s*([\w+#.-]*)\s*$/);
    if (fence) {
      closeBlocks();
      const marker = fence[1] ?? "```";
      const language = normalizeLanguage(fence[2]);
      const code: string[] = [];
      i++;
      while (i < lines.length && !(lines[i] ?? "").trim().startsWith(marker)) {
        code.push(lines[i] ?? "");
        i++;
      }
      const langClass = language ? ` class="language-${language}"` : "";
      html.push(`<pre><code${langClass}>${escapeHtml(code.join("\n"))}</code></pre>`);
      continue;
    }

    // Table: a header row, a |---|---| row, then body rows.
    const nextLine = lines[i + 1] ?? "";
    if (line.includes("|") && isTableSeparator(nextLine)) {
      closeBlocks();
      const header = splitTableRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && (lines[i] ?? "").includes("|") && (lines[i] ?? "").trim() !== "") {
        rows.push(splitTableRow(lines[i] ?? ""));
        i++;
      }
      i--;
      const head = header.map((cell) => `<th><p>${formatInline(cell)}</p></th>`).join("");
      const body = rows
        .map(
          (row) =>
            `<tr>${header
              .map((_h, col) => `<td><p>${formatInline(row[col] ?? "")}</p></td>`)
              .join("")}</tr>`,
        )
        .join("");
      html.push(`<table><tbody><tr>${head}</tr>${body}</tbody></table>`);
      continue;
    }

    const heading = line.match(/^\s*(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      closeBlocks();
      // The editor has three heading levels.
      const level = Math.min((heading[1] ?? "#").length, 3);
      html.push(`<h${level}>${formatInline(heading[2] ?? "")}</h${level}>`);
      continue;
    }

    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      closeBlocks();
      html.push("<hr>");
      continue;
    }

    const task = line.match(/^\s*[-*+]\s+\[([ xX])\]\s+(.*)$/);
    if (task) {
      closeParagraph();
      if (listType !== "task") {
        closeList();
        listType = "task";
        html.push('<ul data-type="taskList">');
      }
      const checked = (task[1] ?? " ").toLowerCase() === "x";
      html.push(
        `<li data-type="taskItem" data-checked="${checked}"><p>${formatInline(task[2] ?? "")}</p></li>`,
      );
      continue;
    }

    const bullet = line.match(/^\s*[-*+]\s+(.*)$/);
    if (bullet) {
      closeParagraph();
      if (listType !== "ul") {
        closeList();
        listType = "ul";
        html.push("<ul>");
      }
      html.push(`<li><p>${formatInline(bullet[1] ?? "")}</p></li>`);
      continue;
    }

    const numbered = line.match(/^\s*(\d+)[.)]\s+(.*)$/);
    if (numbered) {
      closeParagraph();
      if (listType !== "ol") {
        closeList();
        listType = "ol";
        const start = Number(numbered[1] ?? "1");
        html.push(start > 1 ? `<ol start="${start}">` : "<ol>");
      }
      html.push(`<li><p>${formatInline(numbered[2] ?? "")}</p></li>`);
      continue;
    }

    const quote = line.match(/^\s*>\s?(.*)$/);
    if (quote) {
      closeBlocks();
      // Consecutive quote lines are one quote.
      const quoted: string[] = [formatInline(quote[1] ?? "")];
      while (i + 1 < lines.length && /^\s*>/.test(lines[i + 1] ?? "")) {
        i++;
        quoted.push(formatInline((lines[i] ?? "").replace(/^\s*>\s?/, "")));
      }
      html.push(`<blockquote><p>${quoted.join("<br>")}</p></blockquote>`);
      continue;
    }

    if (line.trim() === "") {
      closeBlocks();
      continue;
    }

    closeList();
    paragraph.push(formatInline(line.trim()));
  }

  closeBlocks();
  return html.join("");
};

/** Plain text that is clearly source code (several lines, most of them code-like). */
export const looksLikeCode = (text: string): boolean => {
  const lines = text.replace(/\r\n?/g, "\n").split("\n").filter((l) => l.trim() !== "");
  if (lines.length < 3) return false;
  if (/(^|\n)\s*```/.test(text)) return false;
  const codeLines = lines.filter((l) =>
    /[{};]\s*$|=>|::|^\s*(const|let|var|function|import|export|from|def|class|return|if|for|while|print|console|#include|void|int|float|pub|fn|use|package|public|private|async|await|SELECT|INSERT|UPDATE|CREATE|sudo|npm|pnpm|pip|cd|git)\b|^\s{2,}\S/.test(
      l,
    ),
  ).length;
  return codeLines >= Math.ceil(lines.length * 0.5);
};
