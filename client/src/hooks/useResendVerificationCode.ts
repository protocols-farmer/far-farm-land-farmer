// src/hooks/useResendVerificationCode.ts
"use client";

import { useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { authKeys, useSendVerificationCode } from "@/lib/features/auth/authQueries";
import { getErrorMessage, isApiError } from "@/lib/api/client";
import { useUiStore } from "@/lib/stores/uiStore";
import { useCountdown } from "./useCountdown";

/**
 * "Send me a new code", shared by the verification banner and the verify-email page.
 * The wait between emails comes from the API (nextAllowedInSeconds, or
 * retryAfterSeconds on EMAIL_COOLDOWN), never guessed by the browser.
 */
export function useResendVerificationCode() {
  const queryClient = useQueryClient();
  const sendCode = useSendVerificationCode();
  const resendAt = useUiStore((state) => state.verificationResendAt);
  const setResendIn = useUiStore((state) => state.setVerificationResendIn);
  const secondsLeft = useCountdown(resendAt);

  const resend = async () => {
    try {
      const data = await sendCode.mutateAsync();
      setResendIn(data.nextAllowedInSeconds);
      toast.success("We've sent you a new code. Check your inbox.");
    } catch (error) {
      if (isApiError(error) && error.code === "ALREADY_VERIFIED") {
        await queryClient.invalidateQueries({ queryKey: authKeys.me });
        toast.success("Your email is already verified.");
        return;
      }
      if (isApiError(error) && error.retryAfterSeconds !== null) {
        setResendIn(error.retryAfterSeconds);
      }
      toast.error(getErrorMessage(error, "We couldn't send your code. Please try again."));
    }
  };

  return { resend, isSending: sendCode.isPending, secondsLeft };
}
