"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Editor } from "@tiptap/react";
import katex from "katex";

import "@tiptap/extension-link";
import "@tiptap/extension-color";
import "@tiptap/extension-text-style";
import "@tiptap/extension-underline";
import "@tiptap/extension-subscript";
import "@tiptap/extension-superscript";
import "@tiptap/extension-mathematics";
import "@tiptap/extension-highlight";
import "@tiptap/extension-text-align";
import "@tiptap/extension-table";
import "@tiptap/extension-task-list";
import "@tiptap/extension-code-block-lowlight";
import "@tiptap/extension-image";

import {
  Heading1,
  Heading2,
  Heading3,
  Bold,
  Italic,
  Strikethrough,
  Underline,
  Subscript as SubscriptIcon,
  Superscript as SuperscriptIcon,
  Sigma,
  Highlighter,
  AlignLeft,
  AlignCenter,
  AlignRight,
  List,
  ListOrdered,
  ListChecks,
  Quote,
  Code,
  Minus,
  SeparatorHorizontal,
  Undo,
  Redo,
  Image as ImageIcon,
  Link as LinkIcon,
  Paintbrush,
  Table as TableIcon,
  Trash2,
  Columns,
  Rows,
  Pilcrow,
  Eraser,
  X,
  Check,
  Upload,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Separator } from "@/components/ui/separator";
import { isAllowedLinkHref } from "@/components/shared/editor/contentExtensions";
import { CONTENT_IMAGE_TYPES } from "@/lib/features/posts/postQueries";

/** "example.com/page" -> "https://example.com/page"; mailto: and http(s) links stay. */
export const normalizeLinkInput = (raw: string): string => {
  const value = raw.trim();
  if (value === "") return "";
  if (/^(https?:\/\/|mailto:)/i.test(value)) return value;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return `mailto:${value}`;
  return `https://${value}`;
};

const DEFAULT_COLOR_SWATCH = "#c98a3c";

/** Converts rgb(...) or #rgb to #rrggbb so <input type="color"> never logs format warnings. */
const toHexColor = (value: string | undefined | null): string => {
  if (!value) return DEFAULT_COLOR_SWATCH;
  const trimmed = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed.toLowerCase();
  const shortHex = /^#([0-9a-f]{3})$/i.exec(trimmed);
  if (shortHex) {
    const [r, g, b] = shortHex[1].split("");
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(trimmed);
  if (rgb) {
    const hex = (n: string) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, "0");
    return `#${hex(rgb[1])}${hex(rgb[2])}${hex(rgb[3])}`;
  }
  return DEFAULT_COLOR_SWATCH;
};

interface IconButtonProps {
  onClick: () => void;
  isActive?: boolean;
  disabled?: boolean;
  Icon: React.ElementType;
  label: string;
  className?: string;
}

function IconButton({
  onClick,
  isActive,
  disabled,
  Icon,
  label,
  className,
}: IconButtonProps) {
  return (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "p-2 transition-all disabled:opacity-30",
        "hover:bg-accent hover:text-accent-foreground",
        isActive
          ? "bg-primary text-primary-foreground "
          : "text-foreground",
        className,
      )}
      title={label}
      aria-label={label}
      aria-pressed={isActive}
    >
      <Icon className="w-4 h-4" />
    </button>
  );
}

export interface MathDraft {
  mode: "inline" | "block";
  latex: string;
  /** Defined when editing an existing math node at this ProseMirror position. */
  pos?: number;
}

interface MenuBarProps {
  editor: Editor | null;
  /** The link being edited (null = not editing). Shared with the bubble menu. */
  linkDraft: string | null;
  onLinkDraftChange: (draft: string | null) => void;
  /** The LaTeX formula being inserted or edited (null = closed). */
  mathDraft: MathDraft | null;
  onMathDraftChange: (draft: MathDraft | null) => void;
  /** Pictures can be uploaded from the device (post content only). */
  allowImageUpload: boolean;
  onPickImages: (files: File[]) => void;
  /** false = no picture button at all (opportunities: the API drops pictures). */
  allowPictures?: boolean;
  /** true = show Page break button (Learn notes). */
  allowPageBreaks?: boolean;
}

export default function MenuBar({
  editor,
  linkDraft,
  onLinkDraftChange,
  mathDraft,
  onMathDraftChange,
  allowImageUpload,
  onPickImages,
  allowPictures = true,
  allowPageBreaks = false,
}: MenuBarProps) {
  const [linkError, setLinkError] = useState("");
  const [imageDraft, setImageDraft] = useState<string | null>(null);
  const [imageError, setImageError] = useState("");
  const [mathError, setMathError] = useState("");
  const [, setEditorTick] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Re-render only the toolbar buttons when selection or marks change in TipTap v3.
  useEffect(() => {
    if (!editor) return;
    const bump = () => setEditorTick((t) => (t + 1) % 1_000_000);
    editor.on("selectionUpdate", bump);
    editor.on("transaction", bump);
    return () => {
      editor.off("selectionUpdate", bump);
      editor.off("transaction", bump);
    };
  }, [editor]);

  const mathPreview = useMemo(() => {
    if (!mathDraft) return { html: "", error: "" };
    const trimmed = mathDraft.latex.trim();
    if (!trimmed) return { html: "", error: "" };
    try {
      const html = katex.renderToString(trimmed, {
        displayMode: mathDraft.mode === "block",
        throwOnError: true,
      });
      return { html, error: "" };
    } catch (err) {
      return {
        html: "",
        error: err instanceof Error ? err.message.replace(/^KaTeX parse error:\s*/i, "") : "Invalid LaTeX expression.",
      };
    }
  }, [mathDraft]);

  if (!editor) return null;

  const closeMath = () => {
    onMathDraftChange(null);
    setMathError("");
  };

  const handleMathSubmit = () => {
    if (!mathDraft) return;
    const latex = mathDraft.latex.trim();
    if (!latex) {
      if (mathDraft.pos !== undefined) {
        if (mathDraft.mode === "block") {
          editor.chain().focus().deleteBlockMath({ pos: mathDraft.pos }).run();
        } else {
          editor.chain().focus().deleteInlineMath({ pos: mathDraft.pos }).run();
        }
        closeMath();
        return;
      }
      setMathError("Enter a LaTeX formula (for example: H_2O or \\frac{a}{b}).");
      return;
    }
    if (latex.length > 1000) {
      setMathError("Formulas can be at most 1,000 characters.");
      return;
    }
    if (mathDraft.pos !== undefined) {
      if (mathDraft.mode === "block") {
        editor.chain().focus().updateBlockMath({ latex, pos: mathDraft.pos }).run();
      } else {
        editor.chain().focus().updateInlineMath({ latex, pos: mathDraft.pos }).run();
      }
    } else {
      const chain = editor.chain().focus();
      if (!editor.state.selection.empty) {
        chain.deleteSelection();
      }
      if (mathDraft.mode === "block") {
        chain.insertBlockMath({ latex }).run();
      } else {
        chain.insertInlineMath({ latex }).run();
      }
    }
    closeMath();
  };

  const handleMathDelete = () => {
    if (!mathDraft || mathDraft.pos === undefined) return;
    if (mathDraft.mode === "block") {
      editor.chain().focus().deleteBlockMath({ pos: mathDraft.pos }).run();
    } else {
      editor.chain().focus().deleteInlineMath({ pos: mathDraft.pos }).run();
    }
    closeMath();
  };

  const closeLink = () => {
    onLinkDraftChange(null);
    setLinkError("");
  };

  const handleLinkSubmit = () => {
    const href = normalizeLinkInput(linkDraft ?? "");
    if (href === "") {
      (editor.chain().focus() as any).extendMarkRange("link").unsetLink().run();
      closeLink();
      return;
    }
    if (href.length > 2048) {
      setLinkError("Links can be at most 2,048 characters.");
      return;
    }
    if (!isAllowedLinkHref(href)) {
      setLinkError("Enter a web address (https://...) or an e-mail address.");
      return;
    }
    (editor.chain().focus() as any).extendMarkRange("link").setLink({ href }).run();
    closeLink();
  };

  const closeImage = () => {
    setImageDraft(null);
    setImageError("");
  };

  const handleImageSubmit = () => {
    const src = (imageDraft ?? "").trim();
    if (src.length > 2048) {
      setImageError("Picture addresses can be at most 2,048 characters.");
      return;
    }
    // The API keeps only pictures with a secure (https) address.
    if (!/^https:\/\/\S+$/i.test(src)) {
      setImageError("Enter a secure picture address that starts with https://");
      return;
    }
    (editor.chain().focus() as any).setImage({ src }).run();
    closeImage();
  };

  const inputClass =
    "min-w-0 flex-1 bg-background border px-2 py-1 text-sm outline-none focus:ring-1 focus:ring-primary";

  return (
    <div className="flex flex-wrap items-center gap-0.5 p-1 bg-card z-0">
      {/* Hidden picker behind "Upload" (post content only). */}
      <input
        ref={fileInputRef}
        type="file"
        accept={CONTENT_IMAGE_TYPES.join(",")}
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length > 0) {
            onPickImages(files);
            closeImage();
          }
        }}
      />

      {/* Link Input Mode */}
      {linkDraft !== null ? (
        <div className="flex w-full flex-col gap-1 px-2 py-1 animate-in fade-in slide-in-from-top-1">
          <div className="flex w-full max-w-md items-center gap-2">
            <input
              autoFocus
              aria-label="Link address"
              className={inputClass}
              placeholder="https://... or name@example.com (empty removes the link)"
              value={linkDraft}
              onChange={(e) => {
                onLinkDraftChange(e.target.value);
                setLinkError("");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleLinkSubmit();
                }
                if (e.key === "Escape") closeLink();
              }}
            />
            <IconButton onClick={handleLinkSubmit} Icon={Check} label="Apply link" className="text-primary" />
            <IconButton onClick={closeLink} Icon={X} label="Cancel" className="text-destructive" />
          </div>
          {linkError && <p className="text-xs font-medium text-destructive">{linkError}</p>}
        </div>
      ) : imageDraft !== null ? (
        <div className="flex w-full flex-col gap-1 px-2 py-1 animate-in fade-in slide-in-from-top-1">
          <div className="flex w-full max-w-xl flex-wrap items-center gap-2">
            {allowImageUpload && (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 border bg-primary px-2 py-1 text-xs font-bold text-primary-foreground hover:bg-primary/90"
              >
                <Upload className="h-3.5 w-3.5" />
                Upload from device
              </button>
            )}
            <input
              autoFocus
              aria-label="Picture address"
              className={inputClass}
              placeholder="...or paste a picture address (https://...)"
              value={imageDraft}
              onChange={(e) => {
                setImageDraft(e.target.value);
                setImageError("");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleImageSubmit();
                }
                if (e.key === "Escape") closeImage();
              }}
            />
            <IconButton onClick={handleImageSubmit} Icon={Check} label="Insert picture" className="text-primary" />
            <IconButton onClick={closeImage} Icon={X} label="Cancel" className="text-destructive" />
          </div>
          {allowImageUpload && !imageError && (
            <p className="text-[11px] text-muted-foreground">Upload JPG, PNG, or WebP · up to 8 MB each.</p>
          )}
          {imageError && <p className="text-xs font-medium text-destructive">{imageError}</p>}
        </div>
      ) : mathDraft !== null ? (
        <div className="flex w-full flex-col gap-1.5 px-2 py-1.5 animate-in fade-in slide-in-from-top-1">
          <div className="flex w-full flex-wrap items-center gap-2">
            {mathDraft.pos === undefined ? (
              <div className="inline-flex shrink-0 border bg-background text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => onMathDraftChange({ ...mathDraft, mode: "inline" })}
                  className={cn(
                    "px-2 py-1 transition-colors",
                    mathDraft.mode === "inline"
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  Inline
                </button>
                <button
                  type="button"
                  onClick={() => onMathDraftChange({ ...mathDraft, mode: "block" })}
                  className={cn(
                    "border-l px-2 py-1 transition-colors",
                    mathDraft.mode === "block"
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  Block
                </button>
              </div>
            ) : (
              <span className="shrink-0 border bg-muted px-2 py-1 text-xs font-semibold text-muted-foreground">
                {mathDraft.mode === "block" ? "Block math" : "Inline math"}
              </span>
            )}
            <input
              autoFocus
              aria-label="LaTeX formula"
              className={cn(inputClass, "font-mono text-xs")}
              placeholder="LaTeX, e.g. E = mc^2 or \\frac{a}{b}"
              value={mathDraft.latex}
              onChange={(e) => {
                onMathDraftChange({ ...mathDraft, latex: e.target.value });
                setMathError("");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleMathSubmit();
                }
                if (e.key === "Escape") closeMath();
              }}
            />
            <IconButton onClick={handleMathSubmit} Icon={Check} label="Apply formula" className="text-primary" />
            {mathDraft.pos !== undefined && (
              <IconButton onClick={handleMathDelete} Icon={Trash2} label="Remove formula" className="text-destructive" />
            )}
            <IconButton onClick={closeMath} Icon={X} label="Cancel" className="text-muted-foreground" />
          </div>
          {mathPreview.html && (
            <div
              className="overflow-x-auto border bg-background px-3 py-1.5 text-sm"
              dangerouslySetInnerHTML={{ __html: mathPreview.html }}
            />
          )}
          {(mathError || mathPreview.error) && (
            <p className="text-xs font-medium text-destructive">{mathError || mathPreview.error}</p>
          )}
        </div>
      ) : (
        <>
          {/* --- History Group --- */}
          <div className="flex items-center">
            <IconButton
              onClick={() => editor.chain().focus().undo().run()}
              Icon={Undo}
              label="Undo (Ctrl+Z)"
              disabled={!editor.can().undo()}
            />
            <IconButton
              onClick={() => editor.chain().focus().redo().run()}
              Icon={Redo}
              label="Redo (Ctrl+Shift+Z)"
              disabled={!editor.can().redo()}
            />
            <IconButton
              onClick={() =>
                editor.chain().focus().unsetAllMarks().clearNodes().run()
              }
              Icon={Eraser}
              label="Clear formatting"
            />
          </div>

          <Separator orientation="vertical" className="h-6 mx-1" />

          {/* --- Marks Group --- */}
          <div className="flex items-center">
            <IconButton
              onClick={() => editor.chain().focus().toggleBold().run()}
              isActive={editor.isActive("bold")}
              Icon={Bold}
              label="Bold (Ctrl+B)"
            />
            <IconButton
              onClick={() => editor.chain().focus().toggleItalic().run()}
              isActive={editor.isActive("italic")}
              Icon={Italic}
              label="Italic (Ctrl+I)"
            />
            <IconButton
              onClick={() =>
                (editor.chain().focus() as any).toggleUnderline().run()
              }
              isActive={editor.isActive("underline")}
              Icon={Underline}
              label="Underline (Ctrl+U)"
            />
            <IconButton
              onClick={() => editor.chain().focus().toggleStrike().run()}
              isActive={editor.isActive("strike")}
              Icon={Strikethrough}
              label="Strikethrough"
            />
            <IconButton
              onClick={() => editor.chain().focus().toggleSubscript().run()}
              isActive={editor.isActive("subscript")}
              Icon={SubscriptIcon}
              label="Subscript (Ctrl+,)"
            />
            <IconButton
              onClick={() => editor.chain().focus().toggleSuperscript().run()}
              isActive={editor.isActive("superscript")}
              Icon={SuperscriptIcon}
              label="Superscript (Ctrl+.)"
            />
            <IconButton
              onClick={() =>
                (editor.chain().focus() as any).toggleHighlight().run()
              }
              isActive={editor.isActive("highlight")}
              Icon={Highlighter}
              label="Highlight"
            />

            {/* Color Picker */}
            <div className="flex items-center gap-1 px-2 border-l ml-1">
              <Paintbrush className="w-4 h-4 opacity-60 shrink-0" aria-hidden="true" />
              <input
                type="color"
                aria-label="Text color"
                title="Text color"
                onInput={(e) =>
                  (editor.chain().focus() as any)
                    .setColor((e.target as HTMLInputElement).value)
                    .run()
                }
                value={toHexColor(editor.getAttributes("textStyle").color)}
                className="w-5 h-5 cursor-pointer bg-transparent border border-border p-0"
              />
              {editor.getAttributes("textStyle").color && (
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => (editor.chain().focus() as any).unsetColor().run()}
                  title="Reset text color"
                  aria-label="Reset text color"
                  className="p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <Separator orientation="vertical" className="h-6 mx-1" />

          {/* --- Nodes Group --- */}
          <div className="flex items-center">
            <IconButton
              onClick={() => editor.chain().focus().setParagraph().run()}
              isActive={editor.isActive("paragraph")}
              Icon={Pilcrow}
              label="Paragraph"
            />
            <IconButton
              onClick={() =>
                editor.chain().focus().toggleHeading({ level: 1 }).run()
              }
              isActive={editor.isActive("heading", { level: 1 })}
              Icon={Heading1}
              label="Heading 1"
            />
            <IconButton
              onClick={() =>
                editor.chain().focus().toggleHeading({ level: 2 }).run()
              }
              isActive={editor.isActive("heading", { level: 2 })}
              Icon={Heading2}
              label="Heading 2"
            />
            <IconButton
              onClick={() =>
                editor.chain().focus().toggleHeading({ level: 3 }).run()
              }
              isActive={editor.isActive("heading", { level: 3 })}
              Icon={Heading3}
              label="Heading 3"
            />
          </div>

          <Separator orientation="vertical" className="h-6 mx-1" />

          {/* --- Alignment Group --- */}
          <div className="flex items-center">
            <IconButton
              onClick={() =>
                (editor.chain().focus() as any).setTextAlign("left").run()
              }
              isActive={editor.isActive({ textAlign: "left" })}
              Icon={AlignLeft}
              label="Left"
            />
            <IconButton
              onClick={() =>
                (editor.chain().focus() as any).setTextAlign("center").run()
              }
              isActive={editor.isActive({ textAlign: "center" })}
              Icon={AlignCenter}
              label="Center"
            />
            <IconButton
              onClick={() =>
                (editor.chain().focus() as any).setTextAlign("right").run()
              }
              isActive={editor.isActive({ textAlign: "right" })}
              Icon={AlignRight}
              label="Right"
            />
          </div>

          <Separator orientation="vertical" className="h-6 mx-1" />

          {/* --- Lists & Links Group --- */}
          <div className="flex items-center">
            <IconButton
              onClick={() => editor.chain().focus().toggleBulletList().run()}
              isActive={editor.isActive("bulletList")}
              Icon={List}
              label="Bullet list"
            />
            <IconButton
              onClick={() => editor.chain().focus().toggleOrderedList().run()}
              isActive={editor.isActive("orderedList")}
              Icon={ListOrdered}
              label="Numbered list"
            />
            <IconButton
              onClick={() =>
                (editor.chain().focus() as any).toggleTaskList().run()
              }
              isActive={editor.isActive("taskList")}
              Icon={ListChecks}
              label="Task list"
            />
            <IconButton
              onClick={() => editor.chain().focus().toggleBlockquote().run()}
              isActive={editor.isActive("blockquote")}
              Icon={Quote}
              label="Quote"
            />
            <IconButton
              onClick={() => {
                setLinkError("");
                onLinkDraftChange(editor.getAttributes("link").href || "");
              }}
              isActive={editor.isActive("link")}
              Icon={LinkIcon}
              label="Link (Ctrl+K)"
            />
          </div>

          <Separator orientation="vertical" className="h-6 mx-1" />

          {/* --- Insert Group --- */}
          <div className="flex items-center">
            <IconButton
              onClick={() =>
                (editor.chain().focus() as any)
                  .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
                  .run()
              }
              Icon={TableIcon}
              label="Table"
            />
            <IconButton
              onClick={() =>
                (editor.chain().focus() as any).toggleCodeBlock().run()
              }
              isActive={editor.isActive("codeBlock")}
              Icon={Code}
              label="Code block"
            />
            <IconButton
              onClick={() => {
                setMathError("");
                onLinkDraftChange(null);
                setImageDraft(null);
                const { from, to } = editor.state.selection;
                const selected = from !== to ? editor.state.doc.textBetween(from, to, " ").trim() : "";
                onMathDraftChange({ mode: "inline", latex: selected });
              }}
              isActive={editor.isActive("inlineMath") || editor.isActive("blockMath")}
              Icon={Sigma}
              label="Math formula (LaTeX)"
            />
            {allowPictures && (
              <IconButton
                onClick={() => {
                  setImageError("");
                  setImageDraft("");
                }}
                Icon={ImageIcon}
                label={allowImageUpload ? "Picture (or paste / drop one)" : "Picture from a link"}
              />
            )}
            <IconButton
              onClick={() => editor.chain().focus().setHorizontalRule().run()}
              Icon={Minus}
              label="Horizontal rule"
            />
            {allowPageBreaks && (
              <IconButton
                onClick={() => editor.chain().focus().insertPageMarker().run()}
                Icon={SeparatorHorizontal}
                label="Insert page break"
              />
            )}
          </div>

          {/* --- Table Actions (Dynamic) --- */}
          {(editor as any).can().deleteTable?.() && (
            <div className="flex items-center border-l ml-1 pl-1 bg-primary/10 animate-in fade-in zoom-in-95">
              <IconButton
                onClick={() =>
                  (editor.chain().focus() as any).deleteTable().run()
                }
                Icon={Trash2}
                label="Delete table"
                className="text-destructive"
              />
              <IconButton
                onClick={() =>
                  (editor.chain().focus() as any).addColumnAfter().run()
                }
                Icon={Columns}
                label="Add column"
              />
              <IconButton
                onClick={() =>
                  (editor.chain().focus() as any).addRowAfter().run()
                }
                Icon={Rows}
                label="Add row"
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}
