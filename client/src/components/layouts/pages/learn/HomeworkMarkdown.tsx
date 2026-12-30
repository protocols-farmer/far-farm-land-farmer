// src/components/layouts/pages/learn/HomeworkMarkdown.tsx
//
// Fast, zero-bloat formatting for Homework:
//   - HomeworkMarkdown: renders Markdown (bold, lists, inline code, monochrome code blocks)
//     and KaTeX LaTeX math ($...$ and $$...$$), preserving `$` inside code spans/blocks.
//   - HomeworkMarkdownTextarea: standard <Textarea> with a tiny optional insert strip + Preview toggle.
//   - HomeworkInstructionsContent: renders TipTap HTML instructions (with plain-text fallback).
"use client";

import { useMemo, useRef, useState } from "react";
import DOMPurify from "dompurify";
import katex from "katex";
import "katex/dist/katex.min.css";
import { Remarkable } from "remarkable";
import { linkify } from "remarkable/linkify";

import TiptapRenderer from "@/components/layouts/pages/posts/TiptapRenderer";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

const md = new Remarkable({ html: false, breaks: true, typographer: false }).use(linkify);

const KATEX_PURIFY_CONFIG = {
  ADD_TAGS: [
    "math",
    "semantics",
    "mrow",
    "mi",
    "mo",
    "mn",
    "ms",
    "mtext",
    "msup",
    "msub",
    "msubsup",
    "mfrac",
    "msqrt",
    "mroot",
    "mtable",
    "mtr",
    "mtd",
    "mover",
    "munder",
    "munderover",
    "mspace",
    "mpadded",
    "mstyle",
    "annotation",
  ],
  ADD_ATTR: ["aria-hidden", "style", "encoding", "xmlns", "mathvariant", "stretchy", "fence", "separator"],
};

function renderMathToHtml(raw: string): string {
  const placeholders: string[] = [];
  const hold = (html: string) => {
    const idx = placeholders.length;
    placeholders.push(html);
    return `@@MATH_TOKEN_${idx}@@`;
  };

  // Protect fenced code blocks and inline code spans first so `$` inside code is untouched.
  const codePlaceholders: string[] = [];
  let working = raw.replace(/```[\s\S]*?```|`[^`\n]+`/g, (match) => {
    const idx = codePlaceholders.length;
    codePlaceholders.push(match);
    return `@@CODE_TOKEN_${idx}@@`;
  });

  // Block math: $$ ... $$
  working = working.replace(/\$\$([\s\S]+?)\$\$/g, (_match, expr: string) => {
    const trimmed = expr.trim();
    if (!trimmed) return _match;
    const rendered = katex.renderToString(trimmed, { displayMode: true, throwOnError: false });
    return `\n\n${hold(`<div class="my-2 overflow-x-auto">${rendered}</div>`)}\n\n`;
  });

  // Inline math: $ ... $ (avoid matching currency like "$5 and $10" when followed by space)
  working = working.replace(/(^|[^\\$])\$([^\s$](?:[^$\n]*?[^\s$])?)\$(?!\$)/g, (_match, prefix: string, expr: string) => {
    const rendered = katex.renderToString(expr.trim(), { displayMode: false, throwOnError: false });
    return `${prefix}${hold(rendered)}`;
  });

  // Restore code tokens before Markdown rendering
  working = working.replace(/@@CODE_TOKEN_(\d+)@@/g, (_m, i: string) => codePlaceholders[Number(i)] ?? "");

  let html = md.render(working);

  // Restore rendered KaTeX tokens
  html = html.replace(/@@MATH_TOKEN_(\d+)@@/g, (_m, i: string) => placeholders[Number(i)] ?? "");

  return DOMPurify.sanitize(html, KATEX_PURIFY_CONFIG);
}

export function HomeworkMarkdown({
  content,
  inline = false,
  className,
}: {
  content: string;
  inline?: boolean;
  className?: string;
}) {
  const html = useMemo(() => {
    const trimmed = content.trim();
    if (!trimmed) return "";
    const rendered = renderMathToHtml(content);
    if (inline) {
      // Strip single wrapping <p>...</p> so MCQ options sit cleanly inline.
      const singleP = /^<p>([\s\S]*)<\/p>\s*$/.exec(rendered);
      if (singleP && !singleP[1]?.includes("<p>")) {
        return singleP[1] ?? rendered;
      }
    }
    return rendered;
  }, [content, inline]);

  if (!html) return null;

  if (inline) {
    return (
      <span
        className={cn(
          "break-words [&_code]:border [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.85em]",
          className,
        )}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }

  return (
    <div
      className={cn(
        "prose prose-sm prose-zinc max-w-none wrap-break-word dark:prose-invert",
        "prose-p:my-1.5 prose-ul:my-1.5 prose-ol:my-1.5 prose-li:my-0.5",
        "prose-code:before:content-none prose-code:after:content-none",
        "[&_:not(pre)>code]:border [&_:not(pre)>code]:bg-muted [&_:not(pre)>code]:px-1 [&_:not(pre)>code]:py-0.5 [&_:not(pre)>code]:font-mono [&_:not(pre)>code]:text-[0.85em]",
        "prose-pre:my-2 prose-pre:overflow-x-auto prose-pre:rounded-none prose-pre:border prose-pre:bg-muted prose-pre:p-3 prose-pre:text-foreground",
        className,
      )}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

export function hasHomeworkInstructions(content: string | null | undefined): boolean {
  if (!content) return false;
  const trimmed = content.trim();
  if (!trimmed) return false;
  if (/^<[a-z][\s\S]*>/i.test(trimmed)) {
    return trimmed.replace(/<[^>]*>/g, "").replace(/&nbsp;/gi, " ").trim().length > 0;
  }
  return true;
}

export function HomeworkInstructionsContent({
  content,
  className,
}: {
  content: string;
  className?: string;
}) {
  if (!hasHomeworkInstructions(content)) return null;
  const trimmed = content.trim();
  const looksLikeHtml = /^<[a-z][\s\S]*>/i.test(trimmed);
  if (looksLikeHtml) {
    return (
      <div className={cn("text-sm", className)}>
        <TiptapRenderer content={trimmed} />
      </div>
    );
  }
  return <HomeworkMarkdown content={trimmed} className={className} />;
}

type FormatAction = "bold" | "code" | "codeblock" | "list" | "math";

export function HomeworkMarkdownTextarea({
  id,
  value,
  onChange,
  onBlur,
  rows = 3,
  maxLength,
  placeholder,
  disabled,
  className,
}: {
  id?: string;
  value: string;
  onChange: (next: string) => void;
  onBlur?: () => void;
  rows?: number;
  maxLength?: number;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [preview, setPreview] = useState(false);

  const applyFormat = (action: FormatAction) => {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const selected = value.slice(start, end);

    let insert = "";
    let cursorOffset = 0;

    if (action === "bold") {
      const inner = selected || "bold text";
      insert = `**${inner}**`;
      cursorOffset = selected ? insert.length : 2;
    } else if (action === "code") {
      const inner = selected || "code";
      insert = `\`${inner}\``;
      cursorOffset = selected ? insert.length : 1;
    } else if (action === "codeblock") {
      const inner = selected || "// code here";
      const prefix = start > 0 && value[start - 1] !== "\n" ? "\n" : "";
      insert = `${prefix}\`\`\`\n${inner}\n\`\`\`\n`;
      cursorOffset = prefix.length + 4;
    } else if (action === "list") {
      const inner = selected
        ? selected
            .split("\n")
            .map((line) => (line.trim() ? `- ${line}` : line))
            .join("\n")
        : "- item 1\n- item 2";
      const prefix = start > 0 && value[start - 1] !== "\n" ? "\n" : "";
      insert = `${prefix}${inner}`;
      cursorOffset = insert.length;
    } else if (action === "math") {
      const inner = selected || "x^2 + y^2";
      insert = `$${inner}$`;
      cursorOffset = selected ? insert.length : 1;
    }

    const next = `${value.slice(0, start)}${insert}${value.slice(end)}`;
    if (maxLength !== undefined && next.length > maxLength) return;
    onChange(next);
    setPreview(false);
    window.requestAnimationFrame(() => {
      if (!textareaRef.current) return;
      textareaRef.current.focus();
      const pos = start + cursorOffset;
      textareaRef.current.setSelectionRange(pos, pos);
    });
  };

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-1 border bg-muted/20 px-2 py-1">
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            disabled={disabled}
            onClick={() => applyFormat("bold")}
            className="px-1.5 py-0.5 text-[11px] font-bold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
            title="Bold (**text**)"
          >
            B
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => applyFormat("code")}
            className="px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
            title="Inline code (`code`)"
          >
            `code`
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => applyFormat("codeblock")}
            className="px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
            title="Code block (```)"
          >
            {"{ }"}
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => applyFormat("list")}
            className="px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
            title="Bullet list (- item)"
          >
            • List
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => applyFormat("math")}
            className="px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
            title="LaTeX math ($x^2$ or $$...$$)"
          >
            Σ Math
          </button>
        </div>
        <button
          type="button"
          onClick={() => setPreview((p) => !p)}
          className={cn(
            "px-2 py-0.5 text-[11px] font-semibold transition-colors",
            preview ? "bg-primary/15 text-primary" : "text-muted-foreground hover:bg-accent hover:text-foreground",
          )}
        >
          {preview ? "Edit" : "Preview"}
        </button>
      </div>

      {preview ? (
        <div className="min-h-20 border bg-background/60 p-3 text-sm">
          {value.trim() ? (
            <HomeworkMarkdown content={value} />
          ) : (
            <p className="text-xs italic text-muted-foreground">Nothing to preview yet.</p>
          )}
        </div>
      ) : (
        <Textarea
          ref={textareaRef}
          id={id}
          rows={rows}
          value={value}
          maxLength={maxLength}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          placeholder={placeholder}
          className={cn("max-h-72 overflow-y-auto", className)}
        />
      )}
    </div>
  );
}
