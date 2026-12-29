// src/components/shared/editor/PageMarker.ts
//
// Atomic TipTap block node marking the start of a page in Learn notes and editable
// copies of PDFs: `<div data-type="page-marker" data-page="1"></div>`.
// Keeps sequential 1..N numbering automatically as markers are inserted or deleted.
import { Node, mergeAttributes } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    pageMarker: {
      /** Inserts a page marker at the cursor (also adds Page 1 at the top if needed). */
      insertPageMarker: () => ReturnType;
    };
  }
}

const pageMarkerNumberingKey = new PluginKey("pageMarkerNumbering");

export const PageMarker = Node.create({
  name: "pageMarker",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      page: {
        default: 1,
        parseHTML: (element) => {
          const raw = Number.parseInt(element.getAttribute("data-page") ?? "1", 10);
          return Number.isInteger(raw) && raw >= 1 ? raw : 1;
        },
        renderHTML: (attributes) => {
          const page =
            typeof attributes.page === "number" && Number.isInteger(attributes.page) && attributes.page >= 1
              ? attributes.page
              : 1;
          return { "data-page": String(page) };
        },
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="page-marker"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-type": "page-marker" })];
  },

  addCommands() {
    return {
      insertPageMarker:
        () =>
        ({ state, tr, dispatch }) => {
          const type = this.type;
          const firstChild = state.doc.firstChild;
          const hasLeadingMarker = firstChild?.type === type;
          let existingCount = 0;
          state.doc.forEach((child) => {
            if (child.type === type) existingCount += 1;
          });

          const insertPos = state.selection.to;
          if (!dispatch) return true;

          // Insert the new page break at the cursor first, then prepend Page 1 if the
          // note didn't already begin with a page marker (so text above becomes Page 1).
          const nextNum = existingCount + (hasLeadingMarker ? 1 : 2);
          tr.insert(insertPos, type.create({ page: nextNum }));
          if (!hasLeadingMarker && state.doc.textContent.trim().length > 0) {
            tr.insert(0, type.create({ page: 1 }));
          }
          dispatch(tr.scrollIntoView());
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    const markerType = this.type;
    return [
      new Plugin({
        key: pageMarkerNumberingKey,
        appendTransaction(transactions, _oldState, newState) {
          if (!transactions.some((tr) => tr.docChanged)) return null;
          let expected = 1;
          let tr = newState.tr;
          let changed = false;

          newState.doc.descendants((node, pos) => {
            if (node.type === markerType) {
              if (node.attrs.page !== expected) {
                tr = tr.setNodeMarkup(pos, undefined, { ...node.attrs, page: expected });
                changed = true;
              }
              expected += 1;
              return false;
            }
            return true;
          });

          return changed ? tr : null;
        },
      }),
    ];
  },

  addNodeView() {
    return ({ node }) => {
      const wrapper = document.createElement("div");
      wrapper.className = "tiptap-page-marker";
      wrapper.setAttribute("data-type", "page-marker");
      wrapper.setAttribute("data-page", String(node.attrs.page ?? 1));
      wrapper.setAttribute("contenteditable", "false");

      const label = document.createElement("span");
      label.className = "tiptap-page-marker-label";
      label.textContent = `Page ${node.attrs.page ?? 1}`;
      wrapper.appendChild(label);

      return {
        dom: wrapper,
        update(updatedNode) {
          if (updatedNode.type !== node.type) return false;
          const page = updatedNode.attrs.page ?? 1;
          wrapper.setAttribute("data-page", String(page));
          label.textContent = `Page ${page}`;
          return true;
        },
      };
    };
  },
});
