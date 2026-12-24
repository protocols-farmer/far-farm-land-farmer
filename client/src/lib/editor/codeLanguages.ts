// src/lib/editor/codeLanguages.ts
//
// One syntax highlighter for the whole app: the editor (writing) and the renderer
// (reading) must know the same languages, or a code block highlighted while writing
// would turn plain once published. "common" = the ~35 most used languages, Arduino
// included (sensor and IoT posts).
import { common, createLowlight } from "lowlight";

export const lowlight = createLowlight(common);

/** Languages offered in the code block's picker, in the order shown. */
export const CODE_LANGUAGE_OPTIONS: { value: string; label: string }[] = [
  { value: "plaintext", label: "Plain text" },
  { value: "arduino", label: "Arduino" },
  { value: "bash", label: "Bash" },
  { value: "c", label: "C" },
  { value: "cpp", label: "C++" },
  { value: "csharp", label: "C#" },
  { value: "css", label: "CSS" },
  { value: "diff", label: "Diff" },
  { value: "go", label: "Go" },
  { value: "graphql", label: "GraphQL" },
  { value: "xml", label: "HTML / XML" },
  { value: "ini", label: "INI / TOML" },
  { value: "java", label: "Java" },
  { value: "javascript", label: "JavaScript" },
  { value: "json", label: "JSON" },
  { value: "kotlin", label: "Kotlin" },
  { value: "lua", label: "Lua" },
  { value: "makefile", label: "Makefile" },
  { value: "markdown", label: "Markdown" },
  { value: "php", label: "PHP" },
  { value: "python", label: "Python" },
  { value: "r", label: "R" },
  { value: "ruby", label: "Ruby" },
  { value: "rust", label: "Rust" },
  { value: "scss", label: "SCSS" },
  { value: "shell", label: "Shell session" },
  { value: "sql", label: "SQL" },
  { value: "swift", label: "Swift" },
  { value: "typescript", label: "TypeScript" },
  { value: "yaml", label: "YAML" },
];

/** Readable name of a language id ("cpp" -> "C++"); unknown ids are shown as they are. */
export const getLanguageLabel = (language: string | null | undefined): string => {
  if (!language) return "Code";
  const option = CODE_LANGUAGE_OPTIONS.find((o) => o.value === language);
  return option ? option.label : language;
};

/** Markdown fences use many aliases ("js", "sh", "py", ...): map them to our ids. */
export const LANGUAGE_ALIASES: Record<string, string> = {
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  ts: "typescript",
  tsx: "typescript",
  py: "python",
  sh: "bash",
  zsh: "bash",
  console: "shell",
  html: "xml",
  svg: "xml",
  "c++": "cpp",
  cs: "csharp",
  yml: "yaml",
  toml: "ini",
  md: "markdown",
  ino: "arduino",
  rs: "rust",
  kt: "kotlin",
  rb: "ruby",
  text: "plaintext",
  txt: "plaintext",
};

/** A fence language ("js", "Python") as one the highlighter knows, or null. */
export const normalizeLanguage = (raw: string | null | undefined): string | null => {
  if (!raw) return null;
  const lower = raw.trim().toLowerCase();
  const id = LANGUAGE_ALIASES[lower] ?? lower;
  return lowlight.registered(id) ? id : null;
};
