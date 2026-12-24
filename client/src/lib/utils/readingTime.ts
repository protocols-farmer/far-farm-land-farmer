// src/lib/utils/readingTime.ts
//
// Minutes to read rich content: words of visible text at 225 a minute. Code blocks are
// left out (code is studied, not read at reading speed) and tags never count as words.
export const readingMinutes = (html: string): number => {
  if (!html) return 1;
  const text = html
    .replace(/<pre[\s\S]*?<\/pre>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ");
  const words = text.split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 225));
};
