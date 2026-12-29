// src/features/learn/learn.pages.ts
//
// Shared HTML sanitization + page extraction for Learn notes (personal & class).
// When a note contains explicit `<div data-type="page-marker" data-page="N"></div>`
// dividers (from PDF "Make editable" or inserted in the editor), pages are split
// strictly along those markers and markers are sequentially renumbered 1..N.
// Notes without markers fall back to ~LEARN_PAGE_CHARS text chunking.
import sanitizeHtml from "sanitize-html";
import { CONTENT_SANITIZE_OPTIONS, TEXT_ONLY_OPTIONS } from "../posts/posts.sanitize.ts";
import { LEARN_PAGE_CHARS } from "./learn.types.ts";

// Matches sanitized `<div data-type="page-marker" ...></div>` regardless of attribute order.
const PAGE_MARKER_REGEX =
  /<div\b(?=[^>]*\bdata-type=(?:"page-marker"|'page-marker'))[^>]*>\s*<\/div>/gi;

const htmlFragmentToPlainText = (fragment: string): string => {
  const withBreaks = fragment
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|h1|h2|h3|li|blockquote|pre|tr|div)>/gi, "$&\n\n");
  return sanitizeHtml(withBreaks, TEXT_ONLY_OPTIONS)
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
};

const chunkPlainText = (noteText: string): string[] => {
  const pageTexts: string[] = [];
  let current = "";
  for (const paragraph of noteText.split(/\n{2,}/)) {
    const trimmed = paragraph.trim();
    if (trimmed === "") {
      continue;
    }
    if (current !== "" && current.length + trimmed.length + 2 > LEARN_PAGE_CHARS) {
      pageTexts.push(current);
      current = "";
    }
    if (trimmed.length > LEARN_PAGE_CHARS) {
      let rest = trimmed;
      while (rest.length > LEARN_PAGE_CHARS) {
        pageTexts.push(rest.slice(0, LEARN_PAGE_CHARS));
        rest = rest.slice(LEARN_PAGE_CHARS);
      }
      current = rest;
      continue;
    }
    if (current === "") {
      current = trimmed;
    } else {
      current = `${current}\n\n${trimmed}`;
    }
  }
  if (current !== "") {
    pageTexts.push(current);
  }
  return pageTexts;
};

export const prepareNoteHtmlAndPages = (rawHtml: string): { bodyHtml: string; pageTexts: string[] } => {
  const sanitized = sanitizeHtml(rawHtml.replace(/\u0000/g, ""), CONTENT_SANITIZE_OPTIONS);
  const parts = sanitized.split(PAGE_MARKER_REGEX);

  // Regular note without explicit page markers -> chunk by LEARN_PAGE_CHARS as before.
  if (parts.length <= 1) {
    return {
      bodyHtml: sanitized,
      pageTexts: chunkPlainText(htmlFragmentToPlainText(sanitized)),
    };
  }

  // Note with explicit page markers: parts[0] is content before the first marker,
  // parts[1..] are the sections following each marker.
  const sections: string[] = [];
  const leading = parts[0] ?? "";
  if (htmlFragmentToPlainText(leading) !== "" || /<(?:hr|img|div\b[^>]*data-type="block-math"|span\b[^>]*data-type="inline-math")/i.test(leading)) {
    sections.push(leading);
  }
  for (let i = 1; i < parts.length; i++) {
    sections.push(parts[i] ?? "");
  }

  const renumberedParts: string[] = [];
  const pageTexts: string[] = [];
  for (let i = 0; i < sections.length; i++) {
    const pageNumber = i + 1;
    const sectionHtml = sections[i] ?? "";
    renumberedParts.push(`<div data-type="page-marker" data-page="${pageNumber}"></div>${sectionHtml}`);
    pageTexts.push(htmlFragmentToPlainText(sectionHtml));
  }

  return {
    bodyHtml: renumberedParts.join(""),
    pageTexts,
  };
};
