// src/lib/stores/uiStore.ts
//
// Small client-only UI state (Zustand). Server data lives in TanStack Query, never here.
import { create } from "zustand";

export type InteractionType =
  | "like"
  | "dislike"
  | "save"
  | "comment"
  | "share"
  | "view"
  | "follow"
  | "post an opportunity"
  | "report this"
  | "perform this action";

type UiState = {
  isAuthModalOpen: boolean;
  interactionType: InteractionType;
  openAuthModal: (interactionType: InteractionType) => void;
  closeAuthModal: () => void;

  // When "send a new code" (email verification) works again, as a Date.now()
  // timestamp. Shared by the verification banner and the verify-email page. The
  // server is the real judge: it answers EMAIL_COOLDOWN with the exact wait.
  verificationResendAt: number | null;
  setVerificationResendIn: (seconds: number) => void;
};

export const useUiStore = create<UiState>()((set) => ({
  isAuthModalOpen: false,
  interactionType: "perform this action",
  openAuthModal: (interactionType) => set({ isAuthModalOpen: true, interactionType }),
  closeAuthModal: () => set({ isAuthModalOpen: false }),

  verificationResendAt: null,
  setVerificationResendIn: (seconds) =>
    set({ verificationResendAt: Date.now() + seconds * 1000 }),
}));
