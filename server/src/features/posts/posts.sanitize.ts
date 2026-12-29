// src/features/posts/posts.sanitize.ts
//
// Settings for sanitize-html, shared by everything that stores rich text from the
// editor: post content, guide step descriptions and guide section content.
// Settings only (values); each controller calls sanitizeHtml itself.
import sanitizeHtml from "sanitize-html";

// What may stay in post content: exactly what the editor (Tiptap: headings 1-3, lists,
// task lists, tables, code blocks, links, images, colors, highlight, text align,
// subscript/superscript, KaTeX math) produces. Everything else (script, style, iframe,
// on* handlers, javascript: links, data: images) is removed.
export const CONTENT_SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    "p", "br", "hr", "h1", "h2", "h3",
    "strong", "b", "em", "i", "u", "s", "strike", "sub", "sup", "code", "pre", "blockquote", "mark", "span",
    "ul", "ol", "li", "label", "input", "div",
    "a", "img",
    "table", "colgroup", "col", "thead", "tbody", "tr", "th", "td",
  ],
  allowedAttributes: {
    a: ["href", "target", "rel"],
    img: ["src", "alt", "title", "width", "height"],
    p: ["style"],
    h1: ["style"],
    h2: ["style"],
    h3: ["style"],
    span: ["style", "data-type", "data-latex"],
    div: ["data-type", "data-latex", "data-page"],
    mark: ["style", "data-color"],
    code: ["class"],
    ul: ["data-type"],
    li: ["data-type", "data-checked"],
    input: ["type", "checked", "disabled"],
    table: ["style"],
    col: ["style"],
    th: ["colspan", "rowspan", "colwidth", "style"],
    td: ["colspan", "rowspan", "colwidth", "style"],
  },
  allowedClasses: {
    code: ["language-*"],
  },
  allowedStyles: {
    "*": {
      color: [/^#[0-9a-f]{3,8}$/i, /^rgba?\(\s*[\d.]+%?\s*,\s*[\d.]+%?\s*,\s*[\d.]+%?\s*(,\s*[\d.]+\s*)?\)$/i],
      "background-color": [/^#[0-9a-f]{3,8}$/i, /^rgba?\(\s*[\d.]+%?\s*,\s*[\d.]+%?\s*,\s*[\d.]+%?\s*(,\s*[\d.]+\s*)?\)$/i],
      "text-align": [/^(left|right|center|justify)$/],
      width: [/^\d+(\.\d+)?px$/],
      "min-width": [/^\d+(\.\d+)?px$/],
    },
  },
  allowedSchemes: ["http", "https", "mailto"],
  // Images in the content must be hosted (https): pasted base64 images are dropped.
  allowedSchemesByTag: { img: ["https"] },
  allowProtocolRelative: false,
  disallowedTagsMode: "discard",
  // allowedSchemesByTag does not stop RELATIVE urls ("x", "/foo.png"): drop any image
  // whose src is not a full https link (or that has no src left at all).
  exclusiveFilter: (frame: sanitizeHtml.IFrame): boolean => {
    if (frame.tag !== "img") {
      return false;
    }
    const src = frame.attribs["src"];
    if (src === undefined) {
      return true;
    }
    return !src.startsWith("https://");
  },
  transformTags: {
    // Links open in a new tab and never pass our page to the target.
    a: sanitizeHtml.simpleTransform("a", { target: "_blank", rel: "noopener noreferrer nofollow" }),
  },
};

// Strips every tag: what is left is the text a reader sees (for the length rules).
export const TEXT_ONLY_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [],
  allowedAttributes: {},
};
