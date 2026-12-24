//src/components/layouts/AuthModal.tsx
"use client";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { usePathname, useRouter } from "next/navigation";
import { useUiStore } from "@/lib/stores/uiStore";

export function AuthModal() {
  const router = useRouter();
  const pathname = usePathname();
  const isAuthModalOpen = useUiStore((state) => state.isAuthModalOpen);
  const interactionType = useUiStore((state) => state.interactionType);
  const closeAuthModal = useUiStore((state) => state.closeAuthModal);

  const handleNavigate = (path: string) => {
    closeAuthModal();
    router.push(path);
  };

  return (
    <Dialog open={isAuthModalOpen} onOpenChange={(open) => !open && closeAuthModal()}>
      <DialogContent className="sm:max-w-xs">
        <DialogHeader className="text-center items-center pt-2">
          <DialogTitle className="text-lg font-bold">
            Please log in
          </DialogTitle>
          <DialogDescription className="text-xs px-2 leading-relaxed text-muted-foreground">
            Please log in or create an account to {interactionType}.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-3 mt-4">
          <Button
            size="sm"
            className="font-bold"
            onClick={() =>
              handleNavigate(`/login?callbackUrl=${encodeURIComponent(pathname ?? "/")}`)
            }
          >
            Log in
          </Button>
          <Button
            size="sm"
            variant="secondary"
            className="font-bold"
            onClick={() => handleNavigate("/register")}
          >
            Register
          </Button>
        </div>

        <p className="text-xs text-center text-muted-foreground mt-2">
          Join our community to contribute!
        </p>
      </DialogContent>
    </Dialog>
  );
}
