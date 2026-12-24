// src/components/shared/editor/contentExtensions.ts
//
// The ONE list of what rich content can contain, used by the editor (writing) and the
// renderer (reading). If they differed, something written in the editor could vanish
// or change once published. Editor-only helpers (placeholder, character count, menus,
// file drop) are added by the editor itself.
import type { AnyExtension } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Underline from "@tiptap/extension-underline";
import Link from "@tiptap/extension-link";
import Image from "@tiptap/extension-image";
import TextAlign from "@tiptap/extension-text-align";
import Highlight from "@tiptap/extension-highlight";
import Typography from "@tiptap/extension-typography";
import { TextStyle } from "@tiptap/extension-text-style";
import Color from "@tiptap/extension-color";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { TableHeader } from "@tiptap/extension-table-header";
import { TableCell } from "@tiptap/extension-table-cell";
import { CodeBlock } from "./CodeBlockView";
import { HeadingIds } from "@/lib/editor/headingIds";

/** Links people may add: web pages and e-mail addresses (the API allows the same). */
export const isAllowedLinkHref = (href: string): boolean =>
  /^(https?:\/\/[^\s]+|mailto:[^\s]+)$/i.test(href);

export const contentExtensions = ({ editable }: { editable: boolean }): AnyExtension[] => [
  StarterKit.configure({
    // Replaced below by the highlighted code block, the configured link and underline.
    codeBlock: false,
    link: false,
    underline: false,
    // The editor adds its own, styled drop cursor.
    dropcursor: false,
    heading: { levels: [1, 2, 3] },
  }),
  Typography,
  Underline,
  TextStyle,
  Color,
  Highlight.configure({ multicolor: true }),
  TextAlign.configure({ types: ["heading", "paragraph"] }),
  Link.configure({
    // While writing, a click places the cursor; when reading, it follows the link.
    openOnClick: !editable,
    autolink: true,
    linkOnPaste: true,
    protocols: ["http", "https", "mailto"],
    isAllowedUri: (url) => isAllowedLinkHref(url),
    HTMLAttributes: {
      class: "text-primary underline cursor-pointer",
      target: "_blank",
      rel: "noopener noreferrer nofollow",
    },
  }),
  Image.configure({
    HTMLAttributes: { class: "max-w-full border shadow-sm" },
  }),
  TaskList,
  TaskItem.configure({ nested: true }),
  Table.configure({ resizable: editable }),
  TableRow,
  TableHeader,
  TableCell,
  CodeBlock,
  HeadingIds,
];
