// src/lib/editor/headingIds.ts
//
// Linkable headings. Every heading of rendered content gets an id ("h-watering-plan",
// "h-watering-plan-1" for a repeat), so a table of contents can jump to it and a link
// such as /posts/<id>#h-watering-plan opens at that heading.
//
// The ids are ProseMirror DECORATIONS, not part of the document: the saved HTML stays
// exactly what the writer made, and the ids always follow the current text. The
// table of contents reads the same list with collectHeadings(), so both always agree.
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

export type ContentHeading = {
  id: string;
  text: string;
  level: number;
};

type PositionedHeading = ContentHeading & { pos: number; size: number };

/** "Watering, plan #2" -> "watering-plan-2" (letters of any script are kept). */
export const slugifyHeading = (text: string): string => {
  const slug = text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-");
  return slug || "section";
};

const collectPositioned = (doc: ProseMirrorNode): PositionedHeading[] => {
  const seen = new Map<string, number>();
  const headings: PositionedHeading[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "heading") return true;
    const text = node.textContent.replace(/\s+/g, " ").trim();
    if (text !== "") {
      // Prefixed so a heading can never take the id of something else on the page
      // (a heading called "Comments" vs. the comments section's own anchor).
      const base = `h-${slugifyHeading(text)}`;
      const repeat = seen.get(base) ?? 0;
      seen.set(base, repeat + 1);
      headings.push({
        id: repeat === 0 ? base : `${base}-${repeat}`,
        text,
        level: Number(node.attrs.level ?? 2),
        pos,
        size: node.nodeSize,
      });
    }
    // Headings hold no other blocks.
    return false;
  });
  return headings;
};

/** The headings of a document, in order, with the ids HeadingIds gives them. */
export const collectHeadings = (doc: ProseMirrorNode): ContentHeading[] =>
  collectPositioned(doc).map(({ id, text, level }) => ({ id, text, level }));

const headingIdsKey = new PluginKey<DecorationSet>("headingIds");

const buildDecorations = (doc: ProseMirrorNode): DecorationSet =>
  DecorationSet.create(
    doc,
    collectPositioned(doc).map((heading) =>
      Decoration.node(heading.pos, heading.pos + heading.size, { id: heading.id }),
    ),
  );

export const HeadingIds = Extension.create({
  name: "headingIds",

  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: headingIdsKey,
        state: {
          init: (_config, state) => buildDecorations(state.doc),
          apply: (tr, previous) => (tr.docChanged ? buildDecorations(tr.doc) : previous),
        },
        props: {
          decorations: (state) => headingIdsKey.getState(state),
        },
      }),
    ];
  },
});
