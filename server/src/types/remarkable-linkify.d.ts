// src/types/remarkable-linkify.d.ts
//
// remarkable's linkify plugin, imported by its file path: Node's ES modules can't load
// the "remarkable/linkify" folder (it has no "exports" map). Same type as
// @types/remarkable/linkify.
declare module "remarkable/dist/cjs/linkify.js" {
  import type { Remarkable } from "remarkable";
  export function linkify(md: Remarkable): void;
}
