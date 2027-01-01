// src/components/shared/TurnstileWidget.tsx
//
// Lightweight Cloudflare Turnstile widget using Cloudflare's official explicit
// rendering API. When NEXT_PUBLIC_TURNSTILE_SITE_KEY is empty (local dev without
// keys), renders nothing and stays inactive.
"use client";

import { useEffect, useRef, useState } from "react";
import { useTheme } from "next-themes";

export const TURNSTILE_SITE_KEY = (
  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? ""
).trim();
export const isTurnstileEnabled = TURNSTILE_SITE_KEY !== "";

const TURNSTILE_SCRIPT_SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

type TurnstileRenderOptions = {
  sitekey: string;
  action?: string;
  theme?: "light" | "dark" | "auto";
  size?: "normal" | "flexible" | "compact";
  callback?: (token: string) => void;
  "expired-callback"?: () => void;
  "error-callback"?: () => void;
  "timeout-callback"?: () => void;
};

type TurnstileApi = {
  render: (
    container: HTMLElement,
    options: TurnstileRenderOptions,
  ) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let scriptLoadPromise: Promise<TurnstileApi> | null = null;

const loadTurnstileScript = (): Promise<TurnstileApi> => {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Turnstile requires a browser environment."));
  }
  if (window.turnstile) {
    return Promise.resolve(window.turnstile);
  }
  if (scriptLoadPromise) {
    return scriptLoadPromise;
  }

  scriptLoadPromise = new Promise<TurnstileApi>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${TURNSTILE_SCRIPT_SRC}"]`,
    );

    const onReady = () => {
      if (window.turnstile) {
        resolve(window.turnstile);
      } else {
        scriptLoadPromise = null;
        reject(new Error("Cloudflare Turnstile loaded without exposing window.turnstile."));
      }
    };

    const onError = () => {
      scriptLoadPromise = null;
      reject(new Error("Could not load Cloudflare Turnstile script."));
    };

    if (existing) {
      existing.addEventListener("load", onReady, { once: true });
      existing.addEventListener("error", onError, { once: true });
      return;
    }

    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.addEventListener("load", onReady, { once: true });
    script.addEventListener("error", onError, { once: true });
    document.head.appendChild(script);
  });

  return scriptLoadPromise;
};

export type TurnstileWidgetProps = {
  action: "register" | "forgot-password";
  onToken: (token: string | null) => void;
  resetSignal?: number;
  className?: string;
};

export default function TurnstileWidget({
  action,
  onToken,
  resetSignal = 0,
  className,
}: TurnstileWidgetProps) {
  const { resolvedTheme } = useTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  const prevResetRef = useRef(resetSignal);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    onTokenRef.current = onToken;
  }, [onToken]);

  const widgetTheme: "light" | "dark" | "auto" =
    resolvedTheme === "dark"
      ? "dark"
      : resolvedTheme === "light"
        ? "light"
        : "auto";

  useEffect(() => {
    if (!isTurnstileEnabled) return;

    let cancelled = false;
    const container = containerRef.current;
    if (!container) return;

    loadTurnstileScript()
      .then((api) => {
        if (cancelled || !containerRef.current) return;
        setLoadFailed(false);
        const widgetId = api.render(containerRef.current, {
          sitekey: TURNSTILE_SITE_KEY,
          action,
          theme: widgetTheme,
          size: "flexible",
          callback: (token) => {
            onTokenRef.current(token);
          },
          "expired-callback": () => {
            onTokenRef.current(null);
          },
          "timeout-callback": () => {
            onTokenRef.current(null);
          },
          "error-callback": () => {
            onTokenRef.current(null);
          },
        });
        widgetIdRef.current = widgetId;
      })
      .catch(() => {
        if (cancelled) return;
        setLoadFailed(true);
        onTokenRef.current(null);
      });

    return () => {
      cancelled = true;
      const widgetId = widgetIdRef.current;
      widgetIdRef.current = null;
      if (widgetId && window.turnstile) {
        try {
          window.turnstile.remove(widgetId);
        } catch {
          // Widget may already be torn down on navigation.
        }
      }
      onTokenRef.current(null);
    };
  }, [action, widgetTheme]);

  // Turnstile tokens are single-use: reset the widget whenever the parent bumps resetSignal.
  useEffect(() => {
    if (prevResetRef.current === resetSignal) return;
    prevResetRef.current = resetSignal;
    if (!isTurnstileEnabled) return;
    onTokenRef.current(null);
    if (widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
      } catch {
        // Ignore if the widget is mid-unmount.
      }
    }
  }, [resetSignal]);

  if (!isTurnstileEnabled) return null;

  return (
    <div className={className}>
      <div ref={containerRef} className="min-h-[65px] w-full" />
      {loadFailed && (
        <p className="mt-1 text-xs text-destructive">
          Verification check could not load. Please disable content blockers for
          this page or refresh to try again.
        </p>
      )}
    </div>
  );
}
