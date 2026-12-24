// src/components/shared/editor/CodeBlockView.tsx
//
// How a code block looks, in the editor and when reading:
//   * a header with the language (a picker while writing, a label when reading; an
//     unlabelled block shows the language the highlighter recognised),
//   * Copy (copies the code exactly, never the line breaks the wrap mode adds),
//   * Wrap / Scroll for long lines, remembered on this device and applied to every
//     code block on the page at once.
"use client";

import React, { useMemo, useState, useSyncExternalStore } from "react";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type ReactNodeViewProps,
} from "@tiptap/react";
import { Check, Copy, MoveHorizontal, WrapText } from "lucide-react";
import { cn } from "@/lib/utils";
import { getLanguageLabel, lowlight } from "@/lib/editor/codeLanguages";
import CodeLanguagePicker from "./CodeLanguagePicker";

// ---------------------------------------------------------------- wrap preference

const WRAP_STORAGE_KEY = "ffl:code-wrap";
const WRAP_EVENT = "ffl:code-wrap-change";

const subscribeToWrap = (onChange: () => void) => {
  window.addEventListener(WRAP_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(WRAP_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
};

const readWrap = (): boolean => {
  try {
    return window.localStorage.getItem(WRAP_STORAGE_KEY) === "1";
  } catch {
    // Storage can be blocked (private mode): fall back to scrolling.
    return false;
  }
};

const setWrap = (wrap: boolean) => {
  try {
    window.localStorage.setItem(WRAP_STORAGE_KEY, wrap ? "1" : "0");
  } catch (err) {
    console.error("[CodeBlockView] Could not save the wrap preference", err);
  }
  window.dispatchEvent(new Event(WRAP_EVENT));
};

// ---------------------------------------------------------------- the view

function CodeBlockView({ node, editor, updateAttributes, getPos }: ReactNodeViewProps) {
  const language = (node.attrs.language as string | null) ?? null;
  const isEditable = editor.isEditable;
  const wrap = useSyncExternalStore(subscribeToWrap, readWrap, () => false);
  const [copied, setCopied] = useState(false);

  const code = node.textContent;

  // Readers see what the block is even when the writer didn't pick a language.
  const detectedLanguage = useMemo(() => {
    if (language || isEditable || code.trim() === "") return null;
    try {
      return lowlight.highlightAuto(code).data?.language ?? null;
    } catch (err) {
      console.error("[CodeBlockView] Language detection failed", err);
      return null;
    }
  }, [language, isEditable, code]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("[CodeBlockView] Copying the code failed", err);
    }
  };

  const headerButton =
    "inline-flex items-center gap-1 border bg-background px-2 py-0.5 text-xs font-bold text-muted-foreground transition-colors hover:bg-primary hover:text-primary-foreground";

  return (
    <NodeViewWrapper className="code-block my-6 border bg-card" data-language={language ?? undefined}>
      <div
        contentEditable={false}
        className="flex items-center justify-between gap-2 border-b bg-muted/60 px-2 py-1.5 select-none"
      >
        {isEditable ? (
          <CodeLanguagePicker
            value={language}
            onChange={(next) => updateAttributes({ language: next })}
            onChosen={() => {
              // Put the cursor at the end of this block's code.
              const position = getPos();
              if (typeof position !== "number") {
                editor.commands.focus();
                return;
              }
              editor.chain().focus().setTextSelection(position + node.nodeSize - 1).run();
            }}
          />
        ) : (
          <span className="border bg-primary px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-primary-foreground">
            {getLanguageLabel(language ?? detectedLanguage)}
          </span>
        )}

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setWrap(!wrap)}
            aria-pressed={wrap}
            title={wrap ? "Show long lines on one line" : "Wrap long lines"}
            className={cn(headerButton, wrap && "bg-primary text-primary-foreground")}
          >
            {wrap ? <MoveHorizontal className="h-3 w-3" /> : <WrapText className="h-3 w-3" />}
            <span className="hidden sm:inline">{wrap ? "Scroll" : "Wrap"}</span>
          </button>
          <button
            type="button"
            onClick={handleCopy}
            aria-label="Copy code"
            className={headerButton}
          >
            {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
            <span className="hidden sm:inline">{copied ? "Copied" : "Copy"}</span>
          </button>
        </div>
      </div>

      {/* Inline styles: the theme's `.prose pre` rule would otherwise win. */}
      <pre
        style={{
          margin: 0,
          border: 0,
          whiteSpace: wrap ? "pre-wrap" : "pre",
          wordBreak: wrap ? "break-word" : "normal",
          overflowX: wrap ? "hidden" : "auto",
        }}
      >
        <NodeViewContent<"code">
          as="code"
          className={cn("hljs", language && `language-${language}`)}
        />
      </pre>
    </NodeViewWrapper>
  );
}

/** The code block extension used by the editor AND the renderer. */
export const CodeBlock = CodeBlockLowlight.extend({
  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockView);
  },
}).configure({
  lowlight,
  defaultLanguage: null,
});
