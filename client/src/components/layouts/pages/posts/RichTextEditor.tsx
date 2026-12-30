//src/components/pages/posts/RichTextEditor.tsx
//
// The rich text editor of posts and guides. Same content extensions as the renderer
// (contentExtensions.ts), plus, while writing:
//   * pasted Markdown becomes formatting, pasted source code becomes a code block;
//   * pictures pasted or dropped in are uploaded and placed (post content only:
//     allowImageUpload); elsewhere the writer is pointed to the image field;
//   * a character limit that matches the API's (counted as visible text);
//   * Ctrl+K edits the link at the cursor.
"use client";

import React, { useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";

import { useEditor, EditorContent, Editor } from "@tiptap/react";
import { BubbleMenu, FloatingMenu } from "@tiptap/react/menus";

import BubbleMenuExtension from "@tiptap/extension-bubble-menu";
import FloatingMenuExtension from "@tiptap/extension-floating-menu";
import Placeholder from "@tiptap/extension-placeholder";
import CharacterCount from "@tiptap/extension-character-count";
import Dropcursor from "@tiptap/extension-dropcursor";
import FileHandler from "@tiptap/extension-file-handler";

import MenuBar, { type MathDraft } from "./MenuBar";
import { contentExtensions, type MathClickPayload } from "@/components/shared/editor/contentExtensions";
import { looksLikeCode, markdownToHtml } from "@/lib/editor/markdownPaste";
import {
  CONTENT_IMAGE_MAX_BYTES,
  CONTENT_IMAGE_TYPES,
  uploadContentImage,
} from "@/lib/features/posts/postQueries";
import { getErrorMessage } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import { Bold, Italic, List, Heading2, Code, Link as LinkIcon, Loader2 } from "lucide-react";

const BUBBLE_MENU_OPTIONS = {
  placement: "bottom" as const,
  strategy: "fixed" as const,
  offset: 6,
  flip: true,
  shift: { padding: 8 },
};

const FLOATING_MENU_OPTIONS = {
  placement: "bottom-start" as const,
  strategy: "fixed" as const,
  offset: 6,
  flip: true,
  shift: { padding: 8 },
};

const appendMenuToBody = () => document.body;

function BubbleMenuActions({
  editor,
  onOpenLink,
}: {
  editor: Editor;
  onOpenLink: () => void;
}) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick((t) => (t + 1) % 1_000_000);
    editor.on("selectionUpdate", bump);
    editor.on("transaction", bump);
    return () => {
      editor.off("selectionUpdate", bump);
      editor.off("transaction", bump);
    };
  }, [editor]);

  return (
    <>
      <button
        type="button"
        aria-label="Bold"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => editor.chain().focus().toggleBold().run()}
        className={`p-2 hover:bg-accent ${editor.isActive("bold") ? "text-primary" : ""}`}
      >
        <Bold size={16} />
      </button>
      <button
        type="button"
        aria-label="Italic"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => editor.chain().focus().toggleItalic().run()}
        className={`p-2 hover:bg-accent ${editor.isActive("italic") ? "text-primary" : ""}`}
      >
        <Italic size={16} />
      </button>
      <button
        type="button"
        aria-label="Link"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onOpenLink}
        className={`p-2 hover:bg-accent ${editor.isActive("link") ? "text-primary" : ""}`}
      >
        <LinkIcon size={16} />
      </button>
    </>
  );
}

function EditorStatusFooter({
  editor,
  maxCharacters,
  showCharacterCount,
  uploadingCount,
}: {
  editor: Editor;
  maxCharacters: number;
  showCharacterCount: boolean;
  uploadingCount: number;
}) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick((t) => (t + 1) % 1_000_000);
    editor.on("update", bump);
    return () => {
      editor.off("update", bump);
    };
  }, [editor]);

  const characters = editor.storage.characterCount.characters() as number;
  const words = editor.storage.characterCount.words() as number;
  const nearLimit = characters >= maxCharacters * 0.9;

  return (
    <div className="flex shrink-0 flex-wrap justify-between items-center gap-2 px-4 py-2 border-t text-xs text-muted-foreground bg-card/50">
      <div className="flex items-center gap-3">
        <span>{words.toLocaleString()} words</span>
        {uploadingCount > 0 && (
          <span className="inline-flex items-center gap-1 font-bold text-primary" role="status">
            <Loader2 className="h-3 w-3 animate-spin" />
            Uploading {uploadingCount} picture{uploadingCount === 1 ? "" : "s"}...
          </span>
        )}
      </div>
      {showCharacterCount && (
        <div className={cn(nearLimit && "font-bold text-destructive")}>
          {characters.toLocaleString()} / {maxCharacters.toLocaleString()} characters
        </div>
      )}
    </div>
  );
}

interface RichTextEditorProps {
  initialContent?: string;
  onChange: (htmlContent: string) => void;
  /** Most characters of visible text (the API's limit for this field). */
  maxCharacters?: number;
  /** Pasted / dropped / picked pictures are uploaded into the content (posts only). */
  allowImageUpload?: boolean;
  /** true while pictures are uploading: the form should wait before saving. */
  onUploadingChange?: (uploading: boolean) => void;
  placeholder?: string;
  /** false when the form already shows its own counter next to the label. */
  showCharacterCount?: boolean;
  /** Shown when a picture is pasted where pictures aren't allowed. */
  pictureRefusedMessage?: string;
  /** false = no picture button (pictures are dropped by the API for this field). */
  allowPictures?: boolean;
  /** true = show Page break button in the toolbar (Learn notes). */
  allowPageBreaks?: boolean;
  /** Tailwind min-height utility for the editable canvas (default "min-h-[50vh]"). */
  minHeightClassName?: string;
}

export default function RichTextEditor({
  initialContent = "",
  onChange,
  maxCharacters = 50000,
  showCharacterCount = true,
  allowImageUpload = false,
  onUploadingChange,
  placeholder = "Start typing... (Markdown and code can be pasted too)",
  pictureRefusedMessage = "Pictures can't be pasted here. Use the image field of this form instead.",
  allowPictures = true,
  allowPageBreaks = false,
  minHeightClassName = "min-h-[50vh]",
}: RichTextEditorProps) {
  const [linkDraft, setLinkDraft] = useState<string | null>(null);
  const [mathDraft, setMathDraft] = useState<MathDraft | null>(null);
  const [uploadingCount, setUploadingCount] = useState(0);
  const lastEmittedHtmlRef = useRef<string | null>(null);

  // The editor's callbacks are created once: they read the latest props from refs.
  const allowImageUploadRef = useRef(allowImageUpload);
  const pictureRefusedMessageRef = useRef(pictureRefusedMessage);
  useEffect(() => {
    pictureRefusedMessageRef.current = pictureRefusedMessage;
  }, [pictureRefusedMessage]);
  const editorRef = useRef<Editor | null>(null);
  useEffect(() => {
    allowImageUploadRef.current = allowImageUpload;
  }, [allowImageUpload]);

  const onUploadingChangeRef = useRef(onUploadingChange);
  useEffect(() => {
    onUploadingChangeRef.current = onUploadingChange;
  }, [onUploadingChange]);
  useEffect(() => {
    onUploadingChangeRef.current?.(uploadingCount > 0);
  }, [uploadingCount]);

  /** Uploads pictures one by one and places each where it was dropped / the cursor is. */
  const insertPictures = async (currentEditor: Editor, files: File[], position?: number) => {
    if (!allowImageUploadRef.current) {
      toast.error(pictureRefusedMessageRef.current);
      return;
    }
    let insertAt = position;
    for (const file of files) {
      if (!CONTENT_IMAGE_TYPES.includes(file.type)) {
        toast.error(`"${file.name}" isn't a JPG, PNG or WebP picture.`);
        continue;
      }
      if (file.size > CONTENT_IMAGE_MAX_BYTES) {
        toast.error(`"${file.name}" is larger than 8 MB.`);
        continue;
      }
      setUploadingCount((count) => count + 1);
      try {
        const image = await uploadContentImage(file);
        if (currentEditor.isDestroyed) return;
        const alt = file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim();
        const content = { type: "image", attrs: { src: image.url, alt: alt || null } };
        if (insertAt === undefined) {
          currentEditor.chain().focus().insertContent(content).run();
        } else {
          // The document may have changed during the upload: stay inside it.
          const safeAt = Math.min(insertAt, currentEditor.state.doc.content.size);
          currentEditor.chain().focus().insertContentAt(safeAt, content).run();
          insertAt = undefined;
        }
      } catch (error) {
        toast.error(getErrorMessage(error, `We couldn't upload "${file.name}". Please try again.`));
      } finally {
        setUploadingCount((count) => count - 1);
      }
    }
  };
  const insertPicturesRef = useRef(insertPictures);
  useEffect(() => {
    insertPicturesRef.current = insertPictures;
  });

  const editor = useEditor({
    extensions: [
      ...contentExtensions({
        editable: true,
        onMathClick: (payload: MathClickPayload) => {
          setLinkDraft(null);
          setMathDraft(payload);
        },
      }),
      BubbleMenuExtension,
      FloatingMenuExtension,
      Dropcursor.configure({ color: "var(--primary)", width: 2 }),
      CharacterCount.configure({ limit: maxCharacters }),
      Placeholder.configure({
        placeholder,
        emptyEditorClass: "is-editor-empty",
      }),
      // The callbacks only read the ref when a file is pasted or dropped, never while rendering.
      // eslint-disable-next-line react-hooks/refs
      FileHandler.configure({
        allowedMimeTypes: CONTENT_IMAGE_TYPES,
        onDrop: (currentEditor: Editor, files: File[], pos: number) => {
          void insertPicturesRef.current(currentEditor, files, pos);
        },
        onPaste: (currentEditor: Editor, files: File[]) => {
          void insertPicturesRef.current(currentEditor, files);
        },
      }),
    ],
    content: initialContent,
    editorProps: {
      attributes: {
        class: cn(
          "prose dark:prose-invert max-w-none focus:outline-none p-5",
          minHeightClassName,
        ),
      },
      handlePaste: (_view, event) => {
        const currentEditor = editorRef.current;
        const clipboard = event.clipboardData;
        if (!currentEditor || !clipboard) return false;
        // Pictures are handled by FileHandler, rich text (from web pages, documents)
        // by the editor itself, and anything typed into a code block stays as it is.
        if (clipboard.files.length > 0) return false;
        if (clipboard.getData("text/html")) return false;
        if (currentEditor.isActive("codeBlock")) return false;
        const text = clipboard.getData("text/plain");
        if (!text) return false;

        if (looksLikeCode(text)) {
          event.preventDefault();
          currentEditor
            .chain()
            .focus()
            .insertContent({
              type: "codeBlock",
              content: [{ type: "text", text: text.replace(/\r\n?/g, "\n").replace(/\n+$/, "") }],
            })
            .run();
          return true;
        }

        const html = markdownToHtml(text);
        if (html) {
          event.preventDefault();
          currentEditor.chain().focus().insertContent(html).run();
          return true;
        }
        return false;
      },
      handleKeyDown: (_view, event) => {
        const currentEditor = editorRef.current;
        if (!currentEditor) return false;
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
          event.preventDefault();
          setLinkDraft(currentEditor.getAttributes("link").href || "");
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor: updatedEditor }) => {
      // An empty editor is "", not "<p></p>", so "required" checks work.
      const next = updatedEditor.isEmpty ? "" : updatedEditor.getHTML();
      lastEmittedHtmlRef.current = next;
      onChange(next);
    },
    shouldRerenderOnTransaction: false,
    immediatelyRender: false,
  });

  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  useEffect(() => {
    if (!editor) return;
    if (initialContent === lastEmittedHtmlRef.current) return;
    const current = editor.isEmpty ? "" : editor.getHTML();
    if (initialContent !== current) {
      editor.commands.setContent(initialContent, { emitUpdate: false });
    }
    lastEmittedHtmlRef.current = initialContent;
  }, [initialContent, editor]);

  if (!editor) return null;

  return (
    <div className="flex flex-col h-full w-full border bg-background overflow-hidden shadow-sm relative">
      <div data-testid="tiptap-menubar" className="shrink-0 border-b bg-card sticky top-0 z-20">
        <MenuBar
          editor={editor}
          linkDraft={linkDraft}
          onLinkDraftChange={(next) => {
            if (next !== null) setMathDraft(null);
            setLinkDraft(next);
          }}
          mathDraft={mathDraft}
          onMathDraftChange={(next) => {
            if (next !== null) setLinkDraft(null);
            setMathDraft(next);
          }}
          allowImageUpload={allowImageUpload}
          onPickImages={(files) => void insertPictures(editor, files)}
          allowPictures={allowPictures}
          allowPageBreaks={allowPageBreaks}
        />
      </div>

      <div className="min-h-0 grow overflow-y-auto bg-background custom-scrollbar">
        {/* BUBBLE MENU */}
        <BubbleMenu
          editor={editor}
          options={BUBBLE_MENU_OPTIONS}
          appendTo={appendMenuToBody}
          updateDelay={100}
          data-testid="tiptap-bubble-menu"
          className="fixed flex bg-popover border shadow-md overflow-hidden z-50"
        >
          <BubbleMenuActions
            editor={editor}
            onOpenLink={() => {
              setMathDraft(null);
              setLinkDraft(editor.getAttributes("link").href || "");
            }}
          />
        </BubbleMenu>

        {/* FLOATING MENU */}
        <FloatingMenu
          editor={editor}
          options={FLOATING_MENU_OPTIONS}
          appendTo={appendMenuToBody}
          data-testid="tiptap-floating-menu"
          className="fixed flex gap-1 bg-popover border shadow-md p-1 z-50"
        >
          <button
            type="button"
            aria-label="Heading 2"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() =>
              editor.chain().focus().toggleHeading({ level: 2 }).run()
            }
            className="p-2 hover:bg-accent"
          >
            <Heading2 size={16} />
          </button>
          <button
            type="button"
            aria-label="Bullet list"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor.chain().focus().toggleBulletList().run()}
            className="p-2 hover:bg-accent"
          >
            <List size={16} />
          </button>
          <button
            type="button"
            aria-label="Code block"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() =>
              (editor.chain().focus() as any).toggleCodeBlock().run()
            }
            className="p-2 hover:bg-accent"
          >
            <Code size={16} />
          </button>
        </FloatingMenu>

        <EditorContent editor={editor} />
      </div>

      <EditorStatusFooter
        editor={editor}
        maxCharacters={maxCharacters}
        showCharacterCount={showCharacterCount}
        uploadingCount={uploadingCount}
      />
    </div>
  );
}
