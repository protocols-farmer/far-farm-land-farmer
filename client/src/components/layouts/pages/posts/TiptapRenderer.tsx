//src/components/pages/posts/TiptapRenderer.tsx
//
// Shows saved rich content exactly as the editor made it (same extensions), read-only.
// On top of that, for readers:
//   * headings get ids (see headingIds.ts) and are reported through onHeadingsChange,
//     for a table of contents;
//   * code blocks get a language label, Copy and Wrap / Scroll;
//   * clicking a picture opens it full size, with the content's other pictures.
"use client";

import React, { useEffect, useRef, useState } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import { contentExtensions } from "@/components/shared/editor/contentExtensions";
import { collectHeadings, type ContentHeading } from "@/lib/editor/headingIds";
import ImageLightbox, { type LightboxImage } from "@/components/shared/ImageLightbox";

interface TiptapRendererProps {
  content: string;
  /** Called with the content's headings (in order) whenever the content changes. */
  onHeadingsChange?: (headings: ContentHeading[]) => void;
}

export default function TiptapRenderer({ content, onHeadingsChange }: TiptapRendererProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [lightboxImages, setLightboxImages] = useState<LightboxImage[]>([]);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  // The latest callback, without re-running the content effect when it changes.
  const onHeadingsChangeRef = useRef(onHeadingsChange);
  useEffect(() => {
    onHeadingsChangeRef.current = onHeadingsChange;
  }, [onHeadingsChange]);

  const editor = useEditor({
    editable: false,
    content: content,
    extensions: contentExtensions({ editable: false }),
    editorProps: {
      attributes: {
        class:
          "prose prose-sm md:prose-base lg:prose-lg dark:prose-invert max-w-none focus:outline-none break-words",
      },
    },
    // Important for Next.js hydration
    immediatelyRender: false,
  });

  // The same renderer can show new content (an edited step, another step of a guide).
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (editor.getHTML() !== content) {
      editor.commands.setContent(content, { emitUpdate: false });
    }
    onHeadingsChangeRef.current?.(collectHeadings(editor.state.doc));
  }, [editor, content]);

  // Opening a link to a heading (#h-...) scrolls to it once the content exists.
  useEffect(() => {
    if (!editor) return;
    const hash = window.location.hash;
    if (!hash.startsWith("#h-")) return;
    const target = document.getElementById(decodeURIComponent(hash.slice(1)));
    target?.scrollIntoView({ block: "start" });
  }, [editor, content]);

  const handleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.tagName !== "IMG") return;
    const container = containerRef.current;
    if (!container) return;
    const pictures = Array.from(container.querySelectorAll<HTMLImageElement>(".ProseMirror img"));
    const index = pictures.indexOf(target as HTMLImageElement);
    if (index === -1) return;
    setLightboxImages(pictures.map((img) => ({ url: img.src, alt: img.alt || undefined })));
    setLightboxIndex(index);
  };

  if (!editor) return null;

  return (
    <div
      ref={containerRef}
      onClick={handleClick}
      className="tiptap-renderer-container w-full overflow-x-auto overflow-y-hidden custom-scrollbar [&_.ProseMirror_img]:cursor-zoom-in [&_h1]:scroll-mt-24 [&_h2]:scroll-mt-24 [&_h3]:scroll-mt-24"
    >
      <EditorContent editor={editor} />
      <ImageLightbox
        images={lightboxImages}
        index={lightboxIndex}
        onIndexChange={setLightboxIndex}
        onClose={() => setLightboxIndex(null)}
      />
    </div>
  );
}
