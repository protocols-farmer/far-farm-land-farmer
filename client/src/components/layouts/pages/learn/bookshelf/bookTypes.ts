// src/components/layouts/pages/learn/bookshelf/bookTypes.ts
import type { LearnSearchHit, LearnViewMode } from "@/lib/features/learn/learnTypes";

export type { LearnViewMode };

export interface BookshelfBookActions {
  onCustomize?: (doc: LearnSearchHit) => void;
  onRename?: (doc: LearnSearchHit) => void;
  onMoveShelf?: (doc: LearnSearchHit) => void;
  onShare?: (doc: LearnSearchHit) => void;
  onCopy?: (doc: LearnSearchHit) => void;
  onDelete?: (doc: LearnSearchHit) => void;
}

export interface BookshelfDragState {
  draggingDocId: string | null;
  sourceShelfId: string | null;
}
