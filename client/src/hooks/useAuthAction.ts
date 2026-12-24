//src/hooks/useAuthAction.ts
"use client";

import { useMe } from "@/lib/features/auth/authQueries";
import { useUiStore, type InteractionType } from "@/lib/stores/uiStore";

/** Runs the action for a logged-in user, or asks a guest to log in first. */
export const useAuthAction = () => {
  const { data: me } = useMe();
  const openAuthModal = useUiStore((state) => state.openAuthModal);

  const handleAuthAction = (
    action: () => void,
    interactionType: InteractionType = "perform this action",
  ) => {
    if (me) {
      action();
    } else {
      openAuthModal(interactionType);
    }
  };

  return handleAuthAction;
};
