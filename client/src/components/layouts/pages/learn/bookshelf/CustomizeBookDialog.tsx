// src/components/layouts/pages/learn/bookshelf/CustomizeBookDialog.tsx
"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";

import {
  LEARN_KIND_LABELS,
  type LearnBookCoverColor,
  type LearnBookCoverStyle,
  type LearnDocumentSummary,
  type LearnShelfWoodTone,
} from "@/lib/features/learn/learnTypes";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { BookCoverPicker } from "./BookCoverPicker";

export function CustomizeBookDialog({
  open,
  onOpenChange,
  document,
  woodTone = "walnut",
  pending,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  document: LearnDocumentSummary;
  woodTone?: LearnShelfWoodTone;
  pending: boolean;
  onSave: (values: { coverStyle: LearnBookCoverStyle; coverColor: LearnBookCoverColor }) => Promise<void>;
}) {
  const [coverStyle, setCoverStyle] = useState<LearnBookCoverStyle>(document.coverStyle);
  const [coverColor, setCoverColor] = useState<LearnBookCoverColor>(document.coverColor);

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    await onSave({ coverStyle, coverColor });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Customize book cover</DialogTitle>
          <DialogDescription>
            Choose how &ldquo;{document.title}&rdquo; looks on the wooden bookshelf.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void handleSave(e)} className="space-y-5">
          <BookCoverPicker
            coverStyle={coverStyle}
            coverColor={coverColor}
            onStyleChange={setCoverStyle}
            onColorChange={setCoverColor}
            previewTitle={document.title}
            previewKindLabel={LEARN_KIND_LABELS[document.kind]}
            previewPageCount={document.pageCount}
            previewShared={Boolean(document.shareToken)}
            woodTone={woodTone}
            disabled={pending}
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending} className="font-bold">
              {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save cover
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
