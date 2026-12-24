// src/lib/features/appeals/appealQueries.ts
//
// A suspended or banned member can't log in, so they appeal with the one-time code the
// login gave them (ACCOUNT_BANNED ... appealToken), see server/src/features/appeals:
//   POST /appeals/status   { token }            the sanction and the appeal, if any
//   POST /appeals          { token, message }   send the one appeal (uses the code up)
// The code lives 30 minutes, in sessionStorage only (this tab), never in the URL.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api/client";

export type AppealStatusView = {
  /** false: the account isn't suspended or banned (any more); log in normally. */
  sanctioned: boolean;
  sanction: {
    kind: "suspension" | "ban";
    reason: string;
    endsAt: string | null;
    createdAt: string;
  } | null;
  appeal: {
    status: "pending" | "approved" | "rejected" | "closed";
    message: string;
    createdAt: string;
    decidedAt: string | null;
    decisionNote: string | null;
  } | null;
  /** A sanction with no appeal yet. */
  canAppeal: boolean;
};

export const APPEAL_LIMITS = { messageMin: 20, messageMax: 2000 } as const;

const TOKEN_KEY = "ffl:appeal-token";

export const saveAppealToken = (token: string) => {
  try {
    window.sessionStorage.setItem(TOKEN_KEY, token);
  } catch (error) {
    console.error("[appeals] couldn't keep the appeal code in this tab", error);
  }
};

export const readAppealToken = (): string | null => {
  try {
    return window.sessionStorage.getItem(TOKEN_KEY);
  } catch (error) {
    console.error("[appeals] couldn't read the appeal code", error);
    return null;
  }
};

export const forgetAppealToken = () => {
  try {
    window.sessionStorage.removeItem(TOKEN_KEY);
  } catch (error) {
    console.error("[appeals] couldn't forget the appeal code", error);
  }
};

const appealKeys = { status: (token: string) => ["appeal-status", token] as const };

export const useAppealStatus = (token: string | null) =>
  useQuery({
    queryKey: appealKeys.status(token ?? ""),
    queryFn: ({ signal }) =>
      apiRequest<AppealStatusView>("/appeals/status", { method: "POST", json: { token }, signal }),
    enabled: token !== null,
    retry: false,
    // Sending the appeal uses the code up: the answer kept then must not be re-asked.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });

export const useSubmitAppeal = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ token, message }: { token: string; message: string }) =>
      apiRequest<AppealStatusView>("/appeals", { method: "POST", json: { token, message: message.trim() } }),
    onSuccess: (data, { token }) => {
      // The code is used up; keep the answer to show it.
      queryClient.setQueryData(appealKeys.status(token), data);
    },
  });
};
