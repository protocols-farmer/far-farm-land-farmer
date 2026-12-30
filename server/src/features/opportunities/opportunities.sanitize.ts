// src/features/opportunities/opportunities.sanitize.ts
//
// sanitize-html settings for the description of an opportunity. The same rich text as
// post content (headings, lists, links, colours, code, tables), but NO images: a job ad
// has a logo, and pictures inside it are a common way to hide scam text from search and
// review. Settings only (values); the controller calls sanitizeHtml itself.
import sanitizeHtml from "sanitize-html";

export const DESCRIPTION_SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    "p", "br", "hr", "h1", "h2", "h3",
    "strong", "b", "em", "i", "u", "s", "strike", "sub", "sup", "code", "pre", "blockquote", "mark", "span",
    "ul", "ol", "li", "label", "input", "div",
    "a",
    "table", "colgroup", "col", "thead", "tbody", "tr", "th", "td",
  ],
  allowedAttributes: {
    a: ["href", "target", "rel"],
    p: ["style"],
    h1: ["style"],
    h2: ["style"],
    h3: ["style"],
    span: ["style", "data-type", "data-latex"],
    div: ["data-type", "data-latex"],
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
  // Links: https and mailto only (no plain http: these are shown to job seekers).
  allowedSchemes: ["https", "mailto"],
  allowProtocolRelative: false,
  disallowedTagsMode: "discard",
  transformTags: {
    // Links open in a new tab and never pass our page to the target.
    a: sanitizeHtml.simpleTransform("a", { target: "_blank", rel: "noopener noreferrer nofollow ugc" }),
  },
};

// Strips every tag: what is left is the text a reader sees (length rules and summary).
export const DESCRIPTION_TEXT_ONLY_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [],
  allowedAttributes: {},
};
