// src/components/layouts/pages/learn/LearnAudioControls.tsx
//
// Phase 6 audio components (consistent with Learn's square-corner design):
//   - DocumentListenBar: TTS player bar in DocumentReader (Browser Free + Gemini AI)
//   - SpeakTextButton:   compact speaker button on AI tutor answers
//   - VoiceNoteDialog:   STT modal (live mic dictation/recording OR audio file upload -> Note)
//   - DictateButton:     compact mic button for the Note editor and AI tutor composer
"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileAudio,
  Loader2,
  Mic,
  Pause,
  Play,
  Square,
  Volume2,
  X,
} from "lucide-react";

import { getErrorMessage } from "@/lib/api/client";
import { useAiSettings } from "@/lib/features/learn/learnAiQueries";
import {
  cleanTextForSpeech,
  createBrowserSpeechRecognition,
  fetchDocumentPageText,
  getCachedTtsAudio,
  isBrowserSpeechRecognitionSupported,
  isBrowserSpeechSynthesisSupported,
  makeTtsDocCacheKey,
  makeTtsTextCacheKey,
  requestLearnStt,
  requestLearnTts,
  setCachedTtsAudio,
  transcriptToNoteHtml,
  type BrowserSpeechRecognition,
} from "@/lib/features/learn/learnAudioApi";
import {
  LEARN_AUDIO_ENGINE_LABELS,
  LEARN_DOCUMENT_TITLE_MAX_LENGTH,
  LEARN_NOTE_TEXT_MAX_LENGTH,
  LEARN_PAGE_CHARS,
  LEARN_STT_AUDIO_MAX_BYTES,
  LEARN_STT_LANGUAGE_MAX_LENGTH,
  LEARN_TTS_TEXT_MAX_LENGTH,
  type LearnAudioEngine,
  type LearnDocument,
  type LearnShelf,
} from "@/lib/features/learn/learnTypes";
import { voiceNoteFormSchema } from "@/lib/features/learn/learnSchema";
import FieldCounter from "@/components/shared/FieldCounter";
import { useCreateNote } from "@/lib/features/learn/learnQueries";
import { useCreateClassNote } from "@/lib/features/learn/learnClassesQueries";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

const SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;

// ================================================================ DocumentListenBar

export function DocumentListenBar({
  document,
  currentPage,
  selection,
  onClose,
}: {
  document: LearnDocument;
  currentPage?: number;
  selection?: string;
  onClose: () => void;
}) {
  const { data: settingsData } = useAiSettings();
  const settings = settingsData?.data.settings;
  const hasGeminiKey = settings?.providers.gemini.hasKey ?? false;
  const hasOpenAiKey = settings?.providers.openai.hasKey ?? false;

  const [engineOverride, setEngineOverride] = useState<LearnAudioEngine | null>(null);
  const [voiceOverride, setVoiceOverride] = useState<string | null>(null);
  const [speed, setSpeed] = useState<number>(1);
  const [pageNumber, setPageNumber] = useState<number>(currentPage ?? 1);
  const [useSelection, setUseSelection] = useState<boolean>(Boolean(selection && selection.trim().length > 0));

  // Browser speechSynthesis state
  const [browserState, setBrowserState] = useState<"idle" | "speaking" | "paused">("idle");
  const [loadingPage, setLoadingPage] = useState(false);

  // AI audio state (Gemini or OpenAI)
  const [generating, setGenerating] = useState(false);
  const [aiState, setAiState] = useState<"idle" | "playing" | "paused">("idle");
  const [, setCacheTick] = useState(0);
  const [ttsError, setTtsError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const engine: LearnAudioEngine = (() => {
    const candidate = engineOverride ?? settings?.audio.ttsEngine ?? "browser";
    if (candidate === "gemini" && !hasGeminiKey) return "browser";
    if (candidate === "openai" && !hasOpenAiKey) return "browser";
    return candidate;
  })();
  const voices =
    engine === "openai"
      ? (settings?.audio.openaiTtsVoices ?? [])
      : (settings?.audio.ttsVoices ?? []);
  const defaultVoice =
    engine === "openai"
      ? (settings?.audio.openaiTtsVoice ?? undefined)
      : (settings?.audio.ttsVoice ?? undefined);
  const voice =
    voiceOverride && voices.some((v) => v.id === voiceOverride) ? voiceOverride : defaultVoice;
  const ttsModel =
    engine === "openai"
      ? (settings?.audio.openaiTtsModel ?? undefined)
      : (settings?.audio.ttsModel ?? undefined);
  const totalPages = Math.max(1, document.pageCount);

  const cleanedSelection =
    useSelection && selection && selection.trim() !== ""
      ? cleanTextForSpeech(selection).slice(0, LEARN_TTS_TEXT_MAX_LENGTH)
      : null;

  const cacheKey =
    engine === "gemini" || engine === "openai"
      ? makeTtsDocCacheKey({
          documentId: document.id,
          updatedAt: document.updatedAt,
          pageNumber,
          selectionText: cleanedSelection,
          engine,
          model: ttsModel,
          voice,
        })
      : null;

  const cachedAudio = cacheKey ? getCachedTtsAudio(cacheKey) : null;
  const audioUrl = cachedAudio?.url ?? null;
  const audioLabel = `${cachedAudio?.voice || voice || LEARN_AUDIO_ENGINE_LABELS[engine]} · ${
    cleanedSelection ? "Selection" : `Page ${pageNumber}`
  }`;

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (isBrowserSpeechSynthesisSupported()) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = speed;
    }
  }, [speed, audioUrl]);

  const stopAll = () => {
    abortRef.current?.abort();
    if (isBrowserSpeechSynthesisSupported()) {
      window.speechSynthesis.cancel();
    }
    setBrowserState("idle");
    setAiState("idle");
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
  };

  const resolveTextToSpeak = async (targetPage: number): Promise<string | null> => {
    if (cleanedSelection) {
      return cleanedSelection;
    }
    if (document.pageCount > 0) {
      setLoadingPage(true);
      try {
        const res = await fetchDocumentPageText(document.id, targetPage);
        const cleaned = cleanTextForSpeech(res.data.content);
        if (!cleaned) {
          setTtsError(`Page ${targetPage} has no readable text (it may be an image or blank page).`);
          return null;
        }
        return cleaned.slice(0, LEARN_TTS_TEXT_MAX_LENGTH);
      } catch (err) {
        setTtsError(getErrorMessage(err, "We couldn't read that page's text."));
        return null;
      } finally {
        setLoadingPage(false);
      }
    }
    const fallback = cleanTextForSpeech(document.bodyText ?? document.bodyHtml ?? "");
    if (!fallback) {
      setTtsError("This document has no readable text yet.");
      return null;
    }
    return fallback.slice(0, LEARN_TTS_TEXT_MAX_LENGTH);
  };

  const playOrPauseCachedAudio = () => {
    if (!audioUrl) return;
    setTtsError(null);
    const el = audioRef.current;
    if (!el) return;
    if (aiState === "playing") {
      el.pause();
      setAiState("paused");
      return;
    }
    if (el.ended) el.currentTime = 0;
    el.playbackRate = speed;
    void el.play().catch(() => {
      setAiState("idle");
      setTtsError("Couldn't start audio playback.");
    });
  };

  const handlePlay = async (targetPage = pageNumber) => {
    stopAll();
    setTtsError(null);
    const text = await resolveTextToSpeak(targetPage);
    if (!text) return;

    if (engine === "browser") {
      if (!isBrowserSpeechSynthesisSupported()) {
        setTtsError("Your browser doesn't support built-in speech. Switch to Gemini AI or OpenAI voice.");
        return;
      }
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = speed;
      utterance.onend = () => setBrowserState("idle");
      utterance.onerror = (event) => {
        setBrowserState("idle");
        if (event.error === "canceled" || event.error === "interrupted") return;
        setTtsError(`Browser speech playback failed${event.error ? ` (${event.error})` : ""}.`);
      };
      setBrowserState("speaking");
      window.speechSynthesis.speak(utterance);
      return;
    }

    // Gemini or OpenAI TTS (explicit generate / regenerate)
    const targetCacheKey = makeTtsDocCacheKey({
      documentId: document.id,
      updatedAt: document.updatedAt,
      pageNumber: targetPage,
      selectionText: cleanedSelection,
      engine,
      model: ttsModel,
      voice,
    });
    const controller = new AbortController();
    abortRef.current = controller;
    setGenerating(true);
    try {
      const res = await requestLearnTts({
        text,
        engine: engine,
        model: ttsModel,
        voice,
        signal: controller.signal,
      });
      setCachedTtsAudio(targetCacheKey, res);
      setCacheTick((t) => t + 1);
      setTimeout(() => {
        if (audioRef.current) {
          audioRef.current.currentTime = 0;
          audioRef.current.playbackRate = speed;
          void audioRef.current.play().catch(() => {});
        }
      }, 50);
    } catch (err) {
      if (!controller.signal.aborted) {
        setTtsError(getErrorMessage(err, `We couldn't generate ${LEARN_AUDIO_ENGINE_LABELS[engine]} audio.`));
      }
    } finally {
      setGenerating(false);
    }
  };

  const handlePauseResumeBrowser = () => {
    if (!isBrowserSpeechSynthesisSupported()) return;
    if (browserState === "speaking") {
      window.speechSynthesis.pause();
      setBrowserState("paused");
    } else if (browserState === "paused") {
      window.speechSynthesis.resume();
      setBrowserState("speaking");
    }
  };

  const stepPage = (delta: -1 | 1) => {
    stopAll();
    const next = Math.max(1, Math.min(totalPages, pageNumber + delta));
    setPageNumber(next);
    setUseSelection(false);
  };

  return (
    <div
      className="shrink-0 space-y-2 border-b bg-card/70 px-3 py-2 text-xs"
      role="region"
      aria-label="Listen to document"
      data-testid="document-listen-bar"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold text-primary">Listen</span>

          {/* Engine picker (Browser Free, Gemini AI, OpenAI) */}
          <Select
            value={engine}
            onValueChange={(val) => {
              stopAll();
              setTtsError(null);
              setVoiceOverride(null);
              setEngineOverride(val as LearnAudioEngine);
            }}
          >
          <SelectTrigger className="h-7 w-auto gap-1 px-2 text-xs font-semibold" aria-label="Listen engine">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="browser" className="text-xs">
              {LEARN_AUDIO_ENGINE_LABELS.browser}
            </SelectItem>
            <SelectItem value="gemini" disabled={!hasGeminiKey} className="text-xs">
              {LEARN_AUDIO_ENGINE_LABELS.gemini}
              {!hasGeminiKey ? " (add Gemini key)" : ""}
            </SelectItem>
            <SelectItem value="openai" disabled={!hasOpenAiKey} className="text-xs">
              {LEARN_AUDIO_ENGINE_LABELS.openai}
              {!hasOpenAiKey ? " (add OpenAI key)" : ""}
            </SelectItem>
          </SelectContent>
        </Select>

        {/* AI voice selector */}
        {(engine === "gemini" || engine === "openai") && voices.length > 0 && (
          <Select
            value={voice ?? ""}
            onValueChange={(nextVoice) => {
              stopAll();
              setTtsError(null);
              setVoiceOverride(nextVoice);
            }}
          >
            <SelectTrigger
              className="h-7 w-auto gap-1 px-2 text-xs font-semibold"
              aria-label={engine === "openai" ? "OpenAI voice" : "Gemini voice"}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {voices.map((v) => (
                <SelectItem key={v.id} value={v.id} className="text-xs">
                  {v.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        {/* Scope: selection vs page */}
        {selection && selection.trim() !== "" && (
          <button
            type="button"
            onClick={() => {
              stopAll();
              setUseSelection((v) => !v);
            }}
            className={cn(
              "border px-2 py-1 text-[11px] font-bold transition-colors",
              useSelection ? "border-primary bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground",
            )}
          >
            Selection
          </button>
        )}

        {document.pageCount > 1 && !useSelection && (
          <div className="inline-flex items-center border bg-background">
            <button
              type="button"
              onClick={() => stepPage(-1)}
              disabled={pageNumber <= 1}
              className="px-1.5 py-1 text-muted-foreground hover:text-foreground disabled:opacity-40"
              aria-label="Previous page"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <span className="px-1.5 font-semibold">
              Page {pageNumber}/{totalPages}
            </span>
            <button
              type="button"
              onClick={() => stepPage(1)}
              disabled={pageNumber >= totalPages}
              className="px-1.5 py-1 text-muted-foreground hover:text-foreground disabled:opacity-40"
              aria-label="Next page"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Speed */}
        <Select value={String(speed)} onValueChange={(v) => setSpeed(Number(v))}>
          <SelectTrigger className="h-7 w-auto gap-1 px-2 text-xs font-semibold" aria-label="Playback speed">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SPEEDS.map((s) => (
              <SelectItem key={s} value={String(s)} className="text-xs">
                {s}x
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {/* Controls: single Play/Pause toggle for Browser Free + Stop when active */}
        {engine === "browser" ? (
          <>
            <Button
              type="button"
              size="sm"
              variant="default"
              disabled={loadingPage}
              onClick={() => {
                if (browserState === "idle") {
                  void handlePlay(pageNumber);
                } else {
                  handlePauseResumeBrowser();
                }
              }}
              className="h-7 px-2.5 text-xs font-bold"
              aria-label={
                browserState === "speaking"
                  ? "Pause"
                  : browserState === "paused"
                    ? "Resume"
                    : "Play"
              }
            >
              {loadingPage ? (
                <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
              ) : browserState === "speaking" ? (
                <Pause className="mr-1 h-3.5 w-3.5" />
              ) : (
                <Play className="mr-1 h-3.5 w-3.5" />
              )}
              {browserState === "speaking" ? "Pause" : browserState === "paused" ? "Resume" : "Play"}
            </Button>
            {browserState !== "idle" && (
              <Button
                type="button"
                size="icon"
                variant="outline"
                className="h-7 w-7"
                onClick={stopAll}
                aria-label="Stop listening"
              >
                <Square className="h-3 w-3 fill-current" />
              </Button>
            )}
          </>
        ) : audioUrl ? (
          <div className="inline-flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="default"
              disabled={generating || loadingPage}
              onClick={playOrPauseCachedAudio}
              className="h-7 px-2.5 text-xs font-bold"
              aria-label={
                aiState === "playing" ? "Pause" : aiState === "paused" ? "Resume" : "Listen"
              }
            >
              {aiState === "playing" ? (
                <Pause className="mr-1 h-3.5 w-3.5" />
              ) : (
                <Play className="mr-1 h-3.5 w-3.5" />
              )}
              {aiState === "playing" ? "Pause" : aiState === "paused" ? "Resume" : "Listen"}
            </Button>
            {aiState !== "idle" && (
              <Button
                type="button"
                size="icon"
                variant="outline"
                className="h-7 w-7"
                onClick={stopAll}
                aria-label="Stop listening"
                title="Stop and reset"
              >
                <Square className="h-3 w-3 fill-current" />
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={generating || loadingPage}
              onClick={() => void handlePlay(pageNumber)}
              className="h-7 px-2.5 text-xs font-bold"
            >
              {generating || loadingPage ? (
                <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
              ) : null}
              {generating ? "Generating..." : "Regenerate"}
            </Button>
          </div>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="default"
            disabled={generating || loadingPage}
            onClick={() => void handlePlay(pageNumber)}
            className="h-7 px-2.5 text-xs font-bold"
          >
            {generating || loadingPage ? (
              <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="mr-1 h-3.5 w-3.5" />
            )}
            {generating ? "Generating..." : "Generate & listen"}
          </Button>
        )}
      </div>

      <div className="flex items-center gap-2">
        {audioUrl && (engine === "gemini" || engine === "openai") && (
          <div className="flex items-center gap-2">
            <audio
              key={audioUrl}
              ref={audioRef}
              src={audioUrl}
              controls
              onPlay={() => setAiState("playing")}
              onPause={(e) =>
                setAiState(
                  e.currentTarget.currentTime === 0 || e.currentTarget.ended ? "idle" : "paused",
                )
              }
              onEnded={() => setAiState("idle")}
              className="h-8 max-w-[220px]"
              aria-label={audioLabel}
            />
            <Button asChild size="icon" variant="ghost" className="h-7 w-7" aria-label="Download WAV audio">
              <a href={audioUrl} download={`${document.title.slice(0, 40)}-p${pageNumber}.wav`}>
                <Download className="h-3.5 w-3.5" />
              </a>
            </Button>
          </div>
        )}
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="h-7 w-7"
          onClick={() => {
            stopAll();
            onClose();
          }}
          aria-label="Close Listen bar"
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>
      </div>

      {ttsError && (
        <div
          role="alert"
          data-testid="listen-bar-error"
          className="flex items-start justify-between gap-2 border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive"
        >
          <p className="min-w-0 whitespace-pre-wrap break-words">{ttsError}</p>
          <button
            type="button"
            onClick={() => setTtsError(null)}
            aria-label="Dismiss audio error"
            className="shrink-0 opacity-75 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

// ================================================================ SpeakTextButton (for AI answers)

export function SpeakTextButton({ text }: { text: string }) {
  const { data: settingsData } = useAiSettings();
  const settings = settingsData?.data.settings;
  const hasGeminiKey = settings?.providers.gemini.hasKey ?? false;
  const hasOpenAiKey = settings?.providers.openai.hasKey ?? false;

  const [engineOverride, setEngineOverride] = useState<LearnAudioEngine | null>(null);
  const [voiceOverride, setVoiceOverride] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [playbackState, setPlaybackState] = useState<"idle" | "playing" | "paused">("idle");
  const [, setCacheTick] = useState(0);
  const [ttsError, setTtsError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const engine: LearnAudioEngine = (() => {
    const candidate = engineOverride ?? settings?.audio.ttsEngine ?? "browser";
    if (candidate === "gemini" && !hasGeminiKey) return "browser";
    if (candidate === "openai" && !hasOpenAiKey) return "browser";
    return candidate;
  })();

  const isAiEngine =
    (engine === "gemini" && hasGeminiKey) || (engine === "openai" && hasOpenAiKey);

  const voices =
    engine === "openai"
      ? (settings?.audio.openaiTtsVoices ?? [])
      : engine === "gemini"
        ? (settings?.audio.ttsVoices ?? [])
        : [];
  const defaultVoice =
    engine === "openai"
      ? (settings?.audio.openaiTtsVoice ?? undefined)
      : engine === "gemini"
        ? (settings?.audio.ttsVoice ?? undefined)
        : undefined;
  const voice =
    voiceOverride && voices.some((v) => v.id === voiceOverride) ? voiceOverride : defaultVoice;
  const ttsModel =
    engine === "openai"
      ? (settings?.audio.openaiTtsModel ?? undefined)
      : engine === "gemini"
        ? (settings?.audio.ttsModel ?? undefined)
        : undefined;

  const cleaned = cleanTextForSpeech(text).slice(0, LEARN_TTS_TEXT_MAX_LENGTH);
  const cacheKey =
    isAiEngine && cleaned
      ? makeTtsTextCacheKey({
          engine: engine as "gemini" | "openai",
          model: ttsModel,
          voice,
          text: cleaned,
        })
      : null;
  const cachedAudio = cacheKey ? getCachedTtsAudio(cacheKey) : null;
  const audioUrl = cachedAudio?.url ?? null;

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (isBrowserSpeechSynthesisSupported()) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const stop = () => {
    abortRef.current?.abort();
    if (isBrowserSpeechSynthesisSupported()) {
      window.speechSynthesis.cancel();
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    setPlaybackState("idle");
  };

  const generateAndPlay = async () => {
    if (!isAiEngine || !cleaned || !cacheKey) return;
    stop();
    setTtsError(null);
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    try {
      const res = await requestLearnTts({
        text: cleaned,
        engine: engine as "gemini" | "openai",
        model: ttsModel,
        voice,
        signal: controller.signal,
      });
      setCachedTtsAudio(cacheKey, res);
      setCacheTick((t) => t + 1);
      setPlaybackState("playing");
      setTimeout(() => {
        if (audioRef.current) {
          audioRef.current.currentTime = 0;
          void audioRef.current.play().catch(() => setPlaybackState("idle"));
        }
      }, 40);
    } catch (err) {
      if (!controller.signal.aborted) {
        setTtsError(getErrorMessage(err, "We couldn't read that answer aloud."));
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePrimaryClick = async () => {
    setTtsError(null);
    if (!cleaned) return;

    if (isAiEngine) {
      if (audioUrl && audioRef.current) {
        if (playbackState === "playing") {
          audioRef.current.pause();
          setPlaybackState("paused");
          return;
        }
        if (audioRef.current.ended) audioRef.current.currentTime = 0;
        setPlaybackState("playing");
        void audioRef.current.play().catch(() => {
          setPlaybackState("idle");
          setTtsError("Couldn't start audio playback.");
        });
        return;
      }
      await generateAndPlay();
      return;
    }

    if (!isBrowserSpeechSynthesisSupported()) {
      setTtsError("Your browser doesn't support speech playback. Add a Gemini or OpenAI key in Learn settings for AI voice.");
      return;
    }
    if (playbackState === "playing") {
      window.speechSynthesis.pause();
      setPlaybackState("paused");
      return;
    }
    if (playbackState === "paused") {
      window.speechSynthesis.resume();
      setPlaybackState("playing");
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(cleaned);
    utterance.onend = () => setPlaybackState("idle");
    utterance.onerror = (event) => {
      setPlaybackState("idle");
      if (event.error === "canceled" || event.error === "interrupted") return;
      setTtsError(`Browser speech playback failed${event.error ? ` (${event.error})` : ""}.`);
    };
    setPlaybackState("playing");
    window.speechSynthesis.speak(utterance);
  };

  const voiceLabel = voices.find((v) => v.id === voice)?.label ?? voice;
  const engineShortLabel =
    engine === "gemini"
      ? voiceLabel
        ? `Gemini AI · ${voiceLabel}`
        : "Gemini AI"
      : engine === "openai"
        ? voiceLabel
          ? `OpenAI · ${voiceLabel}`
          : "OpenAI"
        : "Browser";

  const showCachedControls = isAiEngine && audioUrl !== null;

  return (
    <div className="inline-flex max-w-full flex-col items-start gap-1">
      <span className="inline-flex items-center border border-border/70 bg-background/50">
        <button
          type="button"
          onClick={() => void handlePrimaryClick()}
          disabled={busy}
          className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-semibold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
          aria-label={
            playbackState === "playing"
              ? "Pause reading answer"
              : playbackState === "paused"
                ? "Resume reading answer"
                : isAiEngine && !audioUrl
                  ? "Generate and listen to answer"
                  : "Listen to answer"
          }
        >
          {busy ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : playbackState === "playing" ? (
            <Pause className="h-3 w-3 text-primary" />
          ) : playbackState === "paused" ? (
            <Play className="h-3 w-3 text-primary" />
          ) : (
            <Volume2 className="h-3 w-3" />
          )}
          <span>
            {busy
              ? "Generating..."
              : playbackState === "playing"
                ? "Pause"
                : playbackState === "paused"
                  ? "Resume"
                  : isAiEngine && !audioUrl
                    ? "Generate & listen"
                    : "Listen"}
          </span>
        </button>

        {playbackState !== "idle" && (
          <button
            type="button"
            onClick={stop}
            disabled={busy}
            className="inline-flex items-center border-l border-border/70 px-1.5 py-0.5 text-[11px] font-semibold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
            aria-label="Stop reading answer"
            title="Stop and reset"
          >
            <Square className="h-2.5 w-2.5 fill-current" />
          </button>
        )}

        {showCachedControls && (
          <button
            type="button"
            onClick={() => void generateAndPlay()}
            disabled={busy}
            className="inline-flex items-center gap-1 border-l border-border/70 px-1.5 py-0.5 text-[11px] font-semibold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
            aria-label="Regenerate answer audio"
          >
            <span>Regenerate</span>
          </button>
        )}

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              disabled={busy}
              aria-label="Choose listen voice engine"
              title={`Voice engine: ${LEARN_AUDIO_ENGINE_LABELS[engine]}`}
              className="inline-flex items-center gap-0.5 border-l border-border/70 px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
            >
              <span>{engineShortLabel}</span>
              <ChevronDown className="h-2.5 w-2.5" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-48">
            <DropdownMenuLabel className="text-[11px]">Listen engine</DropdownMenuLabel>
            <DropdownMenuItem
              onClick={() => {
                stop();
                setTtsError(null);
                setVoiceOverride(null);
                setEngineOverride("browser");
              }}
              className="flex items-center justify-between text-xs"
            >
              <span>{LEARN_AUDIO_ENGINE_LABELS.browser}</span>
              {engine === "browser" && <Check className="h-3.5 w-3.5 text-primary" />}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!hasGeminiKey}
              onClick={() => {
                stop();
                setTtsError(null);
                setVoiceOverride(null);
                setEngineOverride("gemini");
              }}
              className="flex items-center justify-between text-xs"
            >
              <span>
                {LEARN_AUDIO_ENGINE_LABELS.gemini}
                {!hasGeminiKey ? " (no key)" : ""}
              </span>
              {engine === "gemini" && <Check className="h-3.5 w-3.5 text-primary" />}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!hasOpenAiKey}
              onClick={() => {
                stop();
                setTtsError(null);
                setVoiceOverride(null);
                setEngineOverride("openai");
              }}
              className="flex items-center justify-between text-xs"
            >
              <span>
                {LEARN_AUDIO_ENGINE_LABELS.openai}
                {!hasOpenAiKey ? " (no key)" : ""}
              </span>
              {engine === "openai" && <Check className="h-3.5 w-3.5 text-primary" />}
            </DropdownMenuItem>

            {voices.length > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-[11px]">
                  {engine === "openai" ? "OpenAI voice" : "Gemini voice"}
                </DropdownMenuLabel>
                <div className="max-h-40 overflow-y-auto">
                  {voices.map((v) => (
                    <DropdownMenuItem
                      key={v.id}
                      onClick={() => {
                        stop();
                        setTtsError(null);
                        setVoiceOverride(v.id);
                      }}
                      className="flex items-center justify-between text-xs"
                    >
                      <span className="truncate">{v.label}</span>
                      {voice === v.id && <Check className="h-3.5 w-3.5 shrink-0 text-primary" />}
                    </DropdownMenuItem>
                  ))}
                </div>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>

        {audioUrl && (
          <audio
            key={audioUrl}
            ref={audioRef}
            src={audioUrl}
            onPlay={() => setPlaybackState("playing")}
            onPause={(e) =>
              setPlaybackState(
                e.currentTarget.currentTime === 0 || e.currentTarget.ended ? "idle" : "paused",
              )
            }
            onEnded={() => setPlaybackState("idle")}
            className="hidden"
            aria-hidden="true"
          />
        )}
      </span>
      {ttsError && (
        <div
          role="alert"
          className="flex w-full items-start justify-between gap-2 border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-left text-xs text-destructive"
        >
          <p className="min-w-0 whitespace-pre-wrap break-words">{ttsError}</p>
          <button
            type="button"
            onClick={() => setTtsError(null)}
            aria-label="Dismiss voice error"
            className="shrink-0 opacity-75 hover:opacity-100"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}
    </div>
  );
}

// ================================================================ DictateButton (Note editor & AI composer)

export function DictateButton({
  onTranscript,
  onError,
  disabled,
  compact = false,
  label = "Dictate",
}: {
  onTranscript: (text: string) => void;
  onError?: (message: string | null) => void;
  disabled?: boolean;
  compact?: boolean;
  label?: string;
}) {
  const { data: settingsData } = useAiSettings();
  const settings = settingsData?.data.settings;
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);

  const reportError = (msg: string | null) => {
    if (onError) {
      onError(msg);
    } else {
      setLocalError(msg);
    }
  };

  const unmountedRef = useRef(false);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      recognitionRef.current?.stop();
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        recorderRef.current.onstop = null;
        recorderRef.current.stop();
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const stopRecording = () => {
    if (recognitionRef.current) {
      recognitionRef.current.stop();
      recognitionRef.current = null;
      setRecording(false);
      return;
    }
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    }
  };

  const startRecording = async () => {
    reportError(null);
    const engine = settings?.audio.sttEngine ?? "browser";
    const aiEngine: "gemini" | "openai" | null =
      engine === "gemini" && settings?.providers.gemini.hasKey
        ? "gemini"
        : engine === "openai" && settings?.providers.openai.hasKey
          ? "openai"
          : null;

    if (aiEngine === null) {
      if (!isBrowserSpeechRecognitionSupported()) {
        reportError(
          "Live browser dictation isn't supported in this browser. Add a Gemini or OpenAI key in Learn settings to use AI transcription.",
        );
        return;
      }
      const recognition = createBrowserSpeechRecognition();
      if (!recognition) return;
      recognition.continuous = true;
      recognition.interimResults = false;
      recognition.onresult = (event) => {
        let piece = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const item = event.results[i];
          if (item?.isFinal && item[0]?.transcript) {
            piece = `${piece} ${item[0].transcript}`.trim();
          }
        }
        if (piece) onTranscript(piece);
      };
      recognition.onerror = (event) => {
        setRecording(false);
        recognitionRef.current = null;
        if (event.error && event.error !== "aborted") {
          reportError(`Browser dictation error: ${event.error}`);
        }
      };
      recognition.onend = () => {
        setRecording(false);
        recognitionRef.current = null;
      };
      recognitionRef.current = recognition;
      setRecording(true);
      try {
        recognition.start();
      } catch {
        setRecording(false);
        recognitionRef.current = null;
      }
      return;
    }

    // Gemini or OpenAI mic recording via MediaRecorder -> POST /learn/audio/stt
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      reportError("Microphone recording isn't available in this browser.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        if (unmountedRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          streamRef.current = null;
          chunksRef.current = [];
          return;
        }
        setRecording(false);
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        chunksRef.current = [];
        if (blob.size === 0) return;
        setTranscribing(true);
        try {
          const res = await requestLearnStt({
            file: blob,
            fileName: "dictation.webm",
            engine: aiEngine,
            model: (aiEngine === "openai" ? settings?.audio.openaiSttModel : settings?.audio.sttModel) ?? undefined,
          });
          if (!unmountedRef.current && res.data.text) onTranscript(res.data.text);
        } catch (err) {
          if (!unmountedRef.current) reportError(getErrorMessage(err, "We couldn't transcribe that recording."));
        } finally {
          if (!unmountedRef.current) setTranscribing(false);
        }
      };
      setRecording(true);
      recorder.start();
    } catch {
      reportError("Microphone permission was denied.");
    }
  };

  if (compact) {
    return (
      <div className="inline-flex flex-col items-end gap-1">
        <Button
          type="button"
          size="icon"
          variant={recording ? "destructive" : "ghost"}
          className="h-9 w-9 shrink-0"
          disabled={disabled || transcribing}
          onClick={() => (recording ? stopRecording() : void startRecording())}
          aria-label={recording ? "Stop dictation" : label}
          title={recording ? "Stop recording" : label}
        >
          {transcribing ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : recording ? (
            <Square className="h-3.5 w-3.5 fill-current" />
          ) : (
            <Mic className="h-4 w-4" />
          )}
        </Button>
        {!onError && localError && (
          <p role="alert" className="max-w-52 text-right text-[11px] text-destructive">
            {localError}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="inline-flex flex-col items-start gap-1">
      <Button
        type="button"
        size="sm"
        variant={recording ? "destructive" : "outline"}
        disabled={disabled || transcribing}
        onClick={() => (recording ? stopRecording() : void startRecording())}
        className="font-bold"
      >
        {transcribing ? (
          <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
        ) : recording ? (
          <Square className="mr-1.5 h-3.5 w-3.5 fill-current" />
        ) : (
          <Mic className="mr-1.5 h-3.5 w-3.5 text-primary" />
        )}
        {transcribing ? "Transcribing..." : recording ? "Stop dictating" : label}
      </Button>
      {!onError && localError && (
        <p role="alert" className="text-[11px] text-destructive">
          {localError}
        </p>
      )}
    </div>
  );
}

// ================================================================ MicLevelMeter (live recording bar)

const METER_BARS = 16;

function formatElapsed(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function MicLevelMeter({ stream }: { stream: MediaStream | null }) {
  const [level, setLevel] = useState(0);
  const [heardSound, setHeardSound] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!stream || typeof window === "undefined") return;
    const AudioCtx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.7;
    source.connect(analyser);

    const samples = new Uint8Array(analyser.fftSize);
    let rafId = 0;
    let lastUpdate = 0;
    let smoothed = 0;

    const tick = (now: number) => {
      analyser.getByteTimeDomainData(samples);
      let sumSquares = 0;
      for (let i = 0; i < samples.length; i++) {
        const centered = ((samples[i] ?? 128) - 128) / 128;
        sumSquares += centered * centered;
      }
      const rms = Math.sqrt(sumSquares / samples.length);
      // Scale RMS so normal conversation (~0.05-0.18) fills ~35%-80% of the meter.
      const target = Math.min(100, Math.round(rms * 420));
      smoothed = target > smoothed ? smoothed * 0.4 + target * 0.6 : smoothed * 0.8 + target * 0.2;

      if (now - lastUpdate >= 60) {
        lastUpdate = now;
        const rounded = Math.round(smoothed);
        setLevel(rounded);
        if (rounded >= 8) {
          setHeardSound(true);
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      source.disconnect();
      analyser.disconnect();
      void ctx.close().catch(() => {});
    };
  }, [stream]);

  const activeBars = Math.round((level / 100) * METER_BARS);
  const statusLabel = !stream
    ? "Listening..."
    : level >= 90
      ? "Too loud"
      : level >= 18
        ? "Good level"
        : !heardSound && elapsedSec >= 3
          ? "Very quiet — check mic"
          : "Listening...";
  const statusClass =
    level >= 90
      ? "text-destructive"
      : level >= 18
        ? "text-primary"
        : !heardSound && elapsedSec >= 3
          ? "text-[var(--grade-missed)]"
          : "text-muted-foreground";

  return (
    <div
      className="flex items-center gap-3 border border-primary/30 bg-primary/5 px-3 py-2 text-xs"
      role="status"
      aria-live="off"
      data-testid="mic-level-meter"
    >
      <span className="inline-flex shrink-0 items-center gap-1.5 font-semibold tabular-nums text-foreground">
        <span className="h-2 w-2 animate-pulse bg-destructive" aria-hidden />
        <span>{formatElapsed(elapsedSec)}</span>
      </span>

      {stream && (
        <div
          className="flex h-3.5 min-w-0 flex-1 items-end gap-0.5"
          aria-label={`Microphone volume ${level}%`}
        >
          {Array.from({ length: METER_BARS }).map((_, idx) => {
            const lit = idx < activeBars;
            const barColor = !lit
              ? "bg-muted-foreground/20"
              : idx >= 14
                ? "bg-destructive"
                : idx >= 11
                  ? "bg-[var(--grade-missed)]"
                  : "bg-primary";
            return <span key={idx} className={cn("h-full flex-1 transition-colors duration-75", barColor)} />;
          })}
        </div>
      )}

      <span className={cn("shrink-0 text-[11px] font-semibold", statusClass)}>{statusLabel}</span>
    </div>
  );
}

// ================================================================ VoiceNoteDialog (STT -> Saved Note)

export function VoiceNoteDialog({
  open,
  onOpenChange,
  shelves,
  defaultShelfId,
  classId,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Personal library shelves (omit when classId is set). */
  shelves?: LearnShelf[];
  defaultShelfId?: string;
  /** When set, saves directly to this class shelf instead of a personal shelf. */
  classId?: string;
  onCreated: (documentId: string) => void;
}) {
  const { data: settingsData } = useAiSettings();
  const settings = settingsData?.data.settings;
  const hasGeminiKey = settings?.providers.gemini.hasKey ?? false;
  const hasOpenAiKey = settings?.providers.openai.hasKey ?? false;
  const hasAnySttKey = hasGeminiKey || hasOpenAiKey;

  const createNote = useCreateNote();
  const createClassNote = useCreateClassNote();

  const [engineOverride, setEngineOverride] = useState<LearnAudioEngine | null>(null);
  const [sttModelOverride, setSttModelOverride] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [shelfId, setShelfId] = useState(defaultShelfId ?? shelves?.[0]?.id ?? "");
  const [language, setLanguage] = useState("");
  const [transcript, setTranscript] = useState("");
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [sttError, setSttError] = useState<string | null>(null);
  const [meterStream, setMeterStream] = useState<MediaStream | null>(null);

  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const meterOwnedStreamRef = useRef<MediaStream | null>(null);

  const stopMeterStream = () => {
    meterOwnedStreamRef.current?.getTracks().forEach((t) => t.stop());
    meterOwnedStreamRef.current = null;
    setMeterStream(null);
  };

  const engine: LearnAudioEngine = (() => {
    const candidate = engineOverride ?? settings?.audio.sttEngine ?? "browser";
    if (candidate === "gemini" && !hasGeminiKey) return "browser";
    if (candidate === "openai" && !hasOpenAiKey) return "browser";
    return candidate;
  })();
  const sttModels =
    engine === "openai"
      ? (settings?.audio.openaiSttModels ?? [])
      : (settings?.audio.sttModels ?? []);
  const defaultSttModel =
    engine === "openai"
      ? (settings?.audio.openaiSttModel ?? undefined)
      : (settings?.audio.sttModel ?? undefined);
  const sttModel =
    sttModelOverride && sttModels.some((m) => m.id === sttModelOverride) ? sttModelOverride : defaultSttModel;
  const effectiveShelfId = shelfId || defaultShelfId || shelves?.[0]?.id || "";

  const stopMic = () => {
    if (recognitionRef.current) {
      recognitionRef.current.stop();
      recognitionRef.current = null;
      setRecording(false);
    }
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    }
    stopMeterStream();
  };

  const cancelledRef = useRef(false);

  const cancelMic = () => {
    cancelledRef.current = true;
    if (recognitionRef.current) {
      recognitionRef.current.stop();
      recognitionRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.onstop = null;
      recorderRef.current.stop();
    }
    chunksRef.current = [];
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    meterOwnedStreamRef.current?.getTracks().forEach((t) => t.stop());
    meterOwnedStreamRef.current = null;
    setMeterStream(null);
    setRecording(false);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      cancelMic();
    }
    onOpenChange(nextOpen);
  };

  useEffect(() => {
    if (open) {
      cancelledRef.current = false;
    } else {
      cancelledRef.current = true;
      if (recognitionRef.current) {
        recognitionRef.current.stop();
        recognitionRef.current = null;
      }
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        recorderRef.current.onstop = null;
        recorderRef.current.stop();
      }
      chunksRef.current = [];
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      meterOwnedStreamRef.current?.getTracks().forEach((t) => t.stop());
      meterOwnedStreamRef.current = null;
    }
  }, [open]);

  useEffect(
    () => () => {
      cancelledRef.current = true;
      recognitionRef.current?.stop();
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        recorderRef.current.onstop = null;
        recorderRef.current.stop();
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
      meterOwnedStreamRef.current?.getTracks().forEach((t) => t.stop());
    },
    [],
  );

  const appendTranscript = (piece: string) => {
    const clean = piece.trim();
    if (!clean) return;
    let hitLimit = false;
    setTranscript((prev) => {
      const next = prev.trim() ? `${prev.trim()}\n\n${clean}` : clean;
      if (next.length > LEARN_NOTE_TEXT_MAX_LENGTH) {
        hitLimit = true;
        return next.slice(0, LEARN_NOTE_TEXT_MAX_LENGTH);
      }
      return next;
    });
    if (hitLimit) {
      setSttError(
        `Transcript reached the ${LEARN_NOTE_TEXT_MAX_LENGTH.toLocaleString()}-character limit and was trimmed.`,
      );
    }
  };

  const handleToggleRecord = async () => {
    if (recording) {
      stopMic();
      return;
    }
    setSttError(null);
    if (engine === "browser") {
      if (!isBrowserSpeechRecognitionSupported()) {
        setSttError("Live browser dictation isn't supported in this browser. Switch to Gemini AI or OpenAI, or upload an audio file.");
        return;
      }
      const recognition = createBrowserSpeechRecognition();
      if (!recognition) return;
      recognition.continuous = true;
      recognition.interimResults = false;
      if (language.trim()) recognition.lang = language.trim();
      recognition.onresult = (event) => {
        let piece = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const item = event.results[i];
          if (item?.isFinal && item[0]?.transcript) {
            piece = `${piece} ${item[0].transcript}`.trim();
          }
        }
        if (piece) appendTranscript(piece);
      };
      recognition.onerror = (event) => {
        setRecording(false);
        recognitionRef.current = null;
        stopMeterStream();
        if (event.error && event.error !== "aborted") {
          setSttError(`Browser dictation error: ${event.error}`);
        }
      };
      recognition.onend = () => {
        setRecording(false);
        recognitionRef.current = null;
        stopMeterStream();
      };
      recognitionRef.current = recognition;
      setRecording(true);
      try {
        recognition.start();
      } catch {
        setRecording(false);
        recognitionRef.current = null;
        return;
      }
      // Best-effort live mic meter alongside browser dictation.
      if (typeof navigator !== "undefined" && navigator.mediaDevices?.getUserMedia) {
        void navigator.mediaDevices
          .getUserMedia({ audio: true })
          .then((s) => {
            if (recognitionRef.current !== recognition) {
              s.getTracks().forEach((t) => t.stop());
              return;
            }
            meterOwnedStreamRef.current = s;
            setMeterStream(s);
          })
          .catch(() => {});
      }
      return;
    }

    if ((engine === "gemini" && !hasGeminiKey) || (engine === "openai" && !hasOpenAiKey)) {
      setSttError(`Add your ${LEARN_AUDIO_ENGINE_LABELS[engine]} API key in Learn settings first.`);
      return;
    }
    const aiEngine: "gemini" | "openai" = engine === "openai" ? "openai" : "gemini";
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setSttError("Microphone recording isn't available here. Upload an audio file instead.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      setMeterStream(stream);
      chunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        if (cancelledRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          streamRef.current = null;
          chunksRef.current = [];
          return;
        }
        setRecording(false);
        setMeterStream(null);
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        chunksRef.current = [];
        if (blob.size === 0) return;
        setTranscribing(true);
        try {
          const res = await requestLearnStt({
            file: blob,
            fileName: "voice-note.webm",
            engine: aiEngine,
            model: sttModel,
            language: language.trim() || undefined,
          });
          if (!cancelledRef.current) {
            appendTranscript(res.data.text);
            toast.success("Audio transcribed.");
          }
        } catch (err) {
          if (!cancelledRef.current) setSttError(getErrorMessage(err, "We couldn't transcribe that recording."));
        } finally {
          if (!cancelledRef.current) setTranscribing(false);
        }
      };
      setRecording(true);
      recorder.start();
    } catch {
      setSttError("Microphone permission was denied.");
    }
  };

  const isAiEngine =
    (engine === "gemini" && hasGeminiKey) || (engine === "openai" && hasOpenAiKey);

  const handleAudioFileUpload = async (file: File) => {
    setSttError(null);
    if (!isAiEngine) {
      setSttError(
        hasAnySttKey
          ? "Switch the engine to Gemini AI or OpenAI to transcribe audio files."
          : "Uploading audio files for transcription requires a Gemini or OpenAI key in Learn settings.",
      );
      return;
    }
    if (file.size > LEARN_STT_AUDIO_MAX_BYTES) {
      setSttError("Audio files can be at most 20 MB.");
      return;
    }
    const fileEngine: "gemini" | "openai" = engine === "openai" ? "openai" : "gemini";

    setTranscribing(true);
    try {
      const res = await requestLearnStt({
        file,
        fileName: file.name,
        engine: fileEngine,
        model: sttModel,
        language: language.trim() || undefined,
      });
      appendTranscript(res.data.text);
      if (!title.trim()) {
        setTitle(file.name.replace(/\.[^.]+$/, "").slice(0, LEARN_DOCUMENT_TITLE_MAX_LENGTH));
      }
      toast.success("Audio transcribed into note draft.");
    } catch (err) {
      setSttError(getErrorMessage(err, "We couldn't transcribe that audio file."));
    } finally {
      setTranscribing(false);
    }
  };

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    setSttError(null);
    const parsed = voiceNoteFormSchema.safeParse({ title, language, transcript });
    if (!parsed.success) {
      setSttError(parsed.error.issues[0]?.message ?? "Please check your voice note fields.");
      return;
    }
    const cleanTitle = parsed.data.title || "Voice note";
    const cleanTranscript = parsed.data.transcript;
    const html = transcriptToNoteHtml(cleanTranscript, { paginate: true, pageChars: LEARN_PAGE_CHARS });
    try {
      if (classId) {
        const res = await createClassNote.mutateAsync({ classId, title: cleanTitle, html });
        toast.success("Voice note saved to class shelf.");
        onOpenChange(false);
        setTitle("");
        setTranscript("");
        onCreated(res.data.document.id);
      } else {
        if (!effectiveShelfId) {
          setSttError("Create a shelf first.");
          return;
        }
        const res = await createNote.mutateAsync({ shelfId: effectiveShelfId, title: cleanTitle, html });
        toast.success("Voice note saved.");
        onOpenChange(false);
        setTitle("");
        setTranscript("");
        onCreated(res.data.document.id);
      }
    } catch (err) {
      setSttError(getErrorMessage(err, "We couldn't save that voice note."));
    }
  };

  const saving = createNote.isPending || createClassNote.isPending;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="flex max-h-[90dvh] flex-col overflow-hidden sm:max-w-lg">
        <DialogHeader className="shrink-0">
          <DialogTitle>New voice note</DialogTitle>
          <DialogDescription>
            Dictate with your microphone or upload an audio clip to transcribe and save as an editable note.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSaveNote(e)} className="flex min-h-0 flex-1 flex-col gap-4">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
          {/* Engine & model row */}
          <div className="flex flex-wrap items-center gap-2 border bg-muted/20 p-3">
            <Select
              value={engine}
              onValueChange={(val) => {
                stopMic();
                setSttModelOverride(null);
                setEngineOverride(val as LearnAudioEngine);
              }}
            >
              <SelectTrigger className="h-8 w-auto gap-1 text-xs font-semibold" aria-label="Transcription engine">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="browser" className="text-xs">
                  {LEARN_AUDIO_ENGINE_LABELS.browser}
                </SelectItem>
                <SelectItem value="gemini" disabled={!hasGeminiKey} className="text-xs">
                  {LEARN_AUDIO_ENGINE_LABELS.gemini}
                  {!hasGeminiKey ? " (add Gemini key)" : ""}
                </SelectItem>
                <SelectItem value="openai" disabled={!hasOpenAiKey} className="text-xs">
                  {LEARN_AUDIO_ENGINE_LABELS.openai}
                  {!hasOpenAiKey ? " (add OpenAI key)" : ""}
                </SelectItem>
              </SelectContent>
            </Select>

            {(engine === "gemini" || engine === "openai") && sttModels.length > 0 && (
              <Select value={sttModel ?? ""} onValueChange={setSttModelOverride}>
                <SelectTrigger
                  className="h-8 w-auto gap-1 text-xs font-semibold"
                  aria-label={engine === "openai" ? "OpenAI STT model" : "Gemini STT model"}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {sttModels.map((m) => (
                    <SelectItem key={m.id} value={m.id} className="text-xs">
                      {m.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            <div className="ml-auto flex items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant={recording ? "destructive" : "default"}
                disabled={transcribing}
                onClick={() => void handleToggleRecord()}
                className="h-8 text-xs font-bold"
              >
                {recording ? (
                  <>
                    <Square className="mr-1.5 h-3 w-3 fill-current" /> Stop mic
                  </>
                ) : (
                  <>
                    <Mic className="mr-1.5 h-3.5 w-3.5" /> Record
                  </>
                )}
              </Button>

              {isAiEngine && (
                <>
                  <Label
                    htmlFor="voice-note-audio-file"
                    className={cn(
                      "inline-flex h-8 cursor-pointer items-center gap-1.5 border bg-background px-2.5 text-xs font-bold transition-colors hover:bg-accent",
                      transcribing && "cursor-not-allowed opacity-50",
                    )}
                    title={`Upload audio (WAV, MP3, M4A, WebM, OGG, FLAC, AAC · up to 20 MB) to transcribe with ${LEARN_AUDIO_ENGINE_LABELS[engine]}`}
                  >
                    {transcribing ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <FileAudio className="h-3.5 w-3.5 text-primary" />
                    )}
                    Upload audio
                  </Label>
                  <input
                    id="voice-note-audio-file"
                    type="file"
                    className="sr-only"
                    accept=".wav,.mp3,.m4a,.webm,.ogg,.oga,.flac,.aac,audio/*"
                    disabled={transcribing}
                    onChange={(e) => {
                      const picked = e.target.files?.[0];
                      if (picked) void handleAudioFileUpload(picked);
                      e.target.value = "";
                    }}
                  />
                </>
              )}
            </div>
          </div>

          {isAiEngine && (
            <p className="text-[11px] text-muted-foreground">
              Audio upload: WAV, MP3, M4A, WebM, OGG, FLAC, or AAC · up to 20 MB.
            </p>
          )}

          {open && recording && <MicLevelMeter stream={meterStream} />}

          {sttError && (
            <div
              role="alert"
              data-testid="voice-note-error"
              className="flex items-start justify-between gap-2 border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              <p className="min-w-0 whitespace-pre-wrap break-words">{sttError}</p>
              <button
                type="button"
                onClick={() => setSttError(null)}
                aria-label="Dismiss transcription error"
                className="shrink-0 opacity-75 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {engine === "browser" && (
            <p className="text-xs text-muted-foreground">
              Browser mode supports live mic dictation only.{" "}
              {hasAnySttKey ? (
                "Switch the engine to Gemini AI or OpenAI above to upload audio files."
              ) : (
                <>
                  <Link href="/learn/settings" className="font-semibold text-primary hover:underline">
                    Add your Gemini or OpenAI key in Learn settings
                  </Link>{" "}
                  for AI speech-to-text and audio file uploads.
                </>
              )}
            </p>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="voice-note-title" className="text-xs">
                  Note title
                </Label>
                <FieldCounter count={title.length} max={LEARN_DOCUMENT_TITLE_MAX_LENGTH} />
              </div>
              <Input
                id="voice-note-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Lecture notes"
                maxLength={LEARN_DOCUMENT_TITLE_MAX_LENGTH}
              />
            </div>
            {!classId && shelves && shelves.length > 0 && (
              <div className="space-y-1">
                <Label htmlFor="voice-note-shelf" className="text-xs">
                  Shelf
                </Label>
                <Select value={effectiveShelfId} onValueChange={setShelfId}>
                  <SelectTrigger id="voice-note-shelf" aria-label="Shelf" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {shelves.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="voice-note-lang" className="text-xs">
                  Language hint (optional)
                </Label>
                <FieldCounter count={language.length} max={LEARN_STT_LANGUAGE_MAX_LENGTH} />
              </div>
              <Input
                id="voice-note-lang"
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                placeholder="e.g. English, French"
                maxLength={LEARN_STT_LANGUAGE_MAX_LENGTH}
              />
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="voice-note-transcript" className="text-xs">
                Transcript
              </Label>
              <FieldCounter count={transcript.length} max={LEARN_NOTE_TEXT_MAX_LENGTH} />
            </div>
            <Textarea
              id="voice-note-transcript"
              rows={6}
              value={transcript}
              maxLength={LEARN_NOTE_TEXT_MAX_LENGTH}
              onChange={(e) => setTranscript(e.target.value)}
              className="field-sizing-fixed h-44 min-h-28 max-h-64 resize-y overflow-y-auto"
              placeholder={
                transcribing
                  ? "Transcribing audio..."
                  : recording
                    ? "Listening... speak clearly."
                    : "Record with your mic, upload an audio file, or edit the transcript here..."
              }
            />
          </div>
          </div>

          <DialogFooter className="shrink-0 border-t pt-3">
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={saving || transcribing || !transcript.trim() || transcript.length > LEARN_NOTE_TEXT_MAX_LENGTH}
              className="font-bold"
            >
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save as note
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
