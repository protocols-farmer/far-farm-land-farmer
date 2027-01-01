// src/features/learn/learn.homework.files.ts
//
// Shared validation & text extraction for homework uploads (student answers,
// question sheets, and private marking schemes).
//
// Security rules:
// - PDF, DOCX, and images (student answers only) are verified by magic bytes (up to 25 MB).
// - Text, Markdown, and source code files are strictly allowlisted by extension, capped at
//   2 MB, checked for NUL bytes and valid UTF-8 (blocking renamed executables/binaries), and
//   always stored & served as text/plain (never text/html or text/javascript) with
//   Content-Disposition: attachment and X-Content-Type-Options: nosniff.
import { inspect } from "node:util";
import mammoth from "mammoth";
import { extractText, getDocumentProxy } from "unpdf";

export const LEARN_HOMEWORK_CODE_FILE_MAX_BYTES = 2 * 1024 * 1024;
const EXTRACTED_TEXT_MAX_CHARS = 60_000;

export const LEARN_HOMEWORK_CODE_EXTENSIONS = [
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".c",
  ".h",
  ".cpp",
  ".hpp",
  ".cc",
  ".hh",
  ".java",
  ".kt",
  ".cs",
  ".go",
  ".rs",
  ".rb",
  ".php",
  ".swift",
  ".dart",
  ".scala",
  ".r",
  ".lua",
  ".zig",
  ".asm",
  ".html",
  ".css",
  ".scss",
  ".sql",
  ".sh",
  ".json",
  ".yaml",
  ".yml",
  ".xml",
  ".toml",
  ".csv",
] as const;

const CODE_EXTENSION_SET = new Set<string>(LEARN_HOMEWORK_CODE_EXTENSIONS);

const getFileExtension = (fileName: string): string => {
  const lower = fileName.toLowerCase();
  const dot = lower.lastIndexOf(".");
  if (dot <= 0 || dot === lower.length - 1) return "";
  return lower.slice(dot);
};

export type InspectHomeworkFileResult =
  | { outcome: "ok"; mimeType: string; extractedText: string | null }
  | { outcome: "unsupported_file" }
  | { outcome: "code_file_too_large" };

/**
 * Validates an uploaded homework file buffer and extracts readable text for AI grading.
 * Returns null extractedText when a PDF/DOCX/image has no extractable text.
 */
export const inspectHomeworkUpload = async (
  buffer: Buffer,
  displayName: string,
  options: { allowImages: boolean; logTag: string },
): Promise<InspectHomeworkFileResult> => {
  if (buffer.length === 0) {
    return { outcome: "unsupported_file" };
  }

  const ext = getFileExtension(displayName);
  const isPdf = buffer.subarray(0, 5).toString("latin1") === "%PDF-";
  const isZip =
    buffer.length > 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04;
  const isPng =
    buffer.length > 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47;
  const isJpeg =
    buffer.length > 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff;
  const isWebp =
    buffer.length > 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP";

  let mimeType: string | null = null;
  let isPlainTextOrCode = false;

  if (isPdf && (ext === ".pdf" || ext === "")) {
    mimeType = "application/pdf";
  } else if (isZip && ext === ".docx") {
    mimeType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  } else if (options.allowImages && isPng && (ext === ".png" || ext === "")) {
    mimeType = "image/png";
  } else if (options.allowImages && isJpeg && (ext === ".jpg" || ext === ".jpeg" || ext === "")) {
    mimeType = "image/jpeg";
  } else if (options.allowImages && isWebp && (ext === ".webp" || ext === "")) {
    mimeType = "image/webp";
  } else if (ext === ".txt") {
    mimeType = "text/plain";
    isPlainTextOrCode = true;
  } else if (ext === ".md" || ext === ".markdown") {
    mimeType = "text/markdown";
    isPlainTextOrCode = true;
  } else if (CODE_EXTENSION_SET.has(ext)) {
    // Always store & serve source code as text/plain (never text/html or text/javascript).
    mimeType = "text/plain";
    isPlainTextOrCode = true;
  }

  if (mimeType === null) {
    return { outcome: "unsupported_file" };
  }

  if (isPlainTextOrCode) {
    if (buffer.length > LEARN_HOMEWORK_CODE_FILE_MAX_BYTES) {
      return { outcome: "code_file_too_large" };
    }
    // Reject binary files or executables renamed to .ts / .py / .c / .txt
    if (isPdf || isZip || isPng || isJpeg || isWebp || buffer.includes(0x00)) {
      return { outcome: "unsupported_file" };
    }
    try {
      const decoded = new TextDecoder("utf-8", { fatal: true }).decode(buffer).trim();
      const extractedText = decoded === "" ? null : decoded.slice(0, EXTRACTED_TEXT_MAX_CHARS);
      return { outcome: "ok", mimeType, extractedText };
    } catch (err) {
      process.stderr.write(
        `[${options.logTag}] Decoding ${JSON.stringify(displayName)} as UTF-8 failed: ${inspect(err, { depth: null })}\n`,
      );
      return { outcome: "unsupported_file" };
    }
  }

  let extractedText: string | null = null;
  if (mimeType === "application/pdf") {
    try {
      const pdf = await getDocumentProxy(new Uint8Array(buffer));
      const extracted = await extractText(pdf, { mergePages: true });
      const text = typeof extracted.text === "string" ? extracted.text.replace(/\u0000/g, "").trim() : "";
      if (text !== "") {
        extractedText = text.slice(0, EXTRACTED_TEXT_MAX_CHARS);
      }
    } catch (extractErr) {
      process.stderr.write(
        `[${options.logTag}] Extracting PDF text from ${JSON.stringify(displayName)} failed: ${inspect(extractErr, { depth: null })}\n`,
      );
    }
  } else if (mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
    try {
      const raw = await mammoth.extractRawText({ buffer });
      const text = raw.value.replace(/\u0000/g, "").trim();
      if (text !== "") {
        extractedText = text.slice(0, EXTRACTED_TEXT_MAX_CHARS);
      }
    } catch (extractErr) {
      process.stderr.write(
        `[${options.logTag}] Extracting DOCX text from ${JSON.stringify(displayName)} failed: ${inspect(extractErr, { depth: null })}\n`,
      );
    }
  }

  return { outcome: "ok", mimeType, extractedText };
};
