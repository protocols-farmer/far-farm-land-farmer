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
  isBrowserSpeechRecognitionSupported,
  isBrowserSpeechSynthesisSupported,
  requestLearnStt,
  requestLearnTts,
  transcriptToNoteHtml,
  type BrowserSpeechRecognition,
} from "@/lib/features/learn/learnAudioApi";
import {
  LEARN_AUDIO_ENGINE_LABELS,
  LEARN_DOCUMENT_TITLE_MAX_LENGTH,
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
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioLabel, setAudioLabel] = useState<string>("");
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
      ? (settings?.audio.openaiTtsVoice ?? "coral")
      : (settings?.audio.ttsVoice ?? "Kore");
  const voice =
    voiceOverride && voices.some((v) => v.id === voiceOverride) ? voiceOverride : defaultVoice;
  const ttsModel =
    engine === "openai"
      ? (settings?.audio.openaiTtsModel ?? "gpt-4o-mini-tts")
      : (settings?.audio.ttsModel ?? "gemini-3.8-flash-lite-tts");
  const totalPages = Math.max(1, document.pageCount);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (isBrowserSpeechSynthesisSupported()) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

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
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
  };

  const resolveTextToSpeak = async (targetPage: number): Promise<string | null> => {
    if (useSelection && selection && selection.trim() !== "") {
      return cleanTextForSpeech(selection).slice(0, LEARN_TTS_TEXT_MAX_LENGTH);
    }
    if (document.pageCount > 0) {
      setLoadingPage(true);
      try {
        const res = await fetchDocumentPageText(document.id, targetPage);
        const cleaned = cleanTextForSpeech(res.data.content);
        if (!cleaned) {
          toast.error(`Page ${targetPage} has no readable text (it may be an image or blank page).`);
          return null;
        }
        return cleaned.slice(0, LEARN_TTS_TEXT_MAX_LENGTH);
      } catch (err) {
        toast.error(getErrorMessage(err, "We couldn't read that page's text."));
        return null;
      } finally {
        setLoadingPage(false);
      }
    }
    const fallback = cleanTextForSpeech(document.bodyText ?? document.bodyHtml ?? "");
    if (!fallback) {
      toast.error("This document has no readable text yet.");
      return null;
    }
    return fallback.slice(0, LEARN_TTS_TEXT_MAX_LENGTH);
  };

  const handlePlay = async (targetPage = pageNumber) => {
    stopAll();
    const text = await resolveTextToSpeak(targetPage);
    if (!text) return;

    if (engine === "browser") {
      if (!isBrowserSpeechSynthesisSupported()) {
        toast.error("Your browser doesn't support built-in speech. Switch to Gemini AI voice.");
        return;
      }
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = speed;
      utterance.onend = () => setBrowserState("idle");
      utterance.onerror = () => setBrowserState("idle");
      setBrowserState("speaking");
      window.speechSynthesis.speak(utterance);
      return;
    }

    // Gemini or OpenAI TTS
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
      const nextUrl = URL.createObjectURL(res.blob);
      setAudioUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return nextUrl;
      });
      setAudioLabel(`${res.voice || voice} · ${useSelection && selection ? "Selection" : `Page ${targetPage}`}`);
      setTimeout(() => {
        if (audioRef.current) {
          audioRef.current.playbackRate = speed;
          void audioRef.current.play().catch(() => {});
        }
      }, 50);
    } catch (err) {
      if (!controller.signal.aborted) {
        toast.error(getErrorMessage(err, `We couldn't generate ${LEARN_AUDIO_ENGINE_LABELS[engine]} audio.`));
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
    const next = Math.max(1, Math.min(totalPages, pageNumber + delta));
    setPageNumber(next);
    setUseSelection(false);
  };

  return (
    <div
      className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b bg-card/70 px-3 py-2 text-xs"
      role="region"
      aria-label="Listen to document"
      data-testid="document-listen-bar"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-bold text-primary">Listen</span>

        {/* Engine picker (Browser Free, Gemini AI, OpenAI) */}
        <Select
          value={engine}
          onValueChange={(val) => {
            stopAll();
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
          <Select value={voice} onValueChange={setVoiceOverride}>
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
            onClick={() => setUseSelection((v) => !v)}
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
            {generating ? "Generating..." : "Generate & play"}
          </Button>
        )}
      </div>

      <div className="flex items-center gap-2">
        {audioUrl && (engine === "gemini" || engine === "openai") && (
          <div className="flex items-center gap-2">
            <audio ref={audioRef} src={audioUrl} controls className="h-8 max-w-[220px]" aria-label={audioLabel} />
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
  );
}

// ================================================================ SpeakTextButton (for AI answers)

export function SpeakTextButton({ text }: { text: string }) {
  const { data: settingsData } = useAiSettings();
  const settings = settingsData?.data.settings;
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    return () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

  const stop = () => {
    if (isBrowserSpeechSynthesisSupported()) {
      window.speechSynthesis.cancel();
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    setPlaying(false);
  };

  const toggle = async () => {
    if (playing) {
      stop();
      return;
    }
    const cleaned = cleanTextForSpeech(text).slice(0, LEARN_TTS_TEXT_MAX_LENGTH);
    if (!cleaned) return;

    const engine = settings?.audio.ttsEngine ?? "browser";
    const useGemini = engine === "gemini" && settings?.providers.gemini.hasKey;
    const useOpenAi = engine === "openai" && settings?.providers.openai.hasKey;
    if (useGemini || useOpenAi) {
      setBusy(true);
      try {
        const res = await requestLearnTts({
          text: cleaned,
          engine: useOpenAi ? "openai" : "gemini",
          model: useOpenAi ? settings.audio.openaiTtsModel : settings.audio.ttsModel,
          voice: useOpenAi ? settings.audio.openaiTtsVoice : settings.audio.ttsVoice,
        });
        const nextUrl = URL.createObjectURL(res.blob);
        setAudioUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return nextUrl;
        });
        setPlaying(true);
        setTimeout(() => {
          if (audioRef.current) {
            void audioRef.current.play().catch(() => setPlaying(false));
          }
        }, 40);
      } catch (err) {
        toast.error(getErrorMessage(err, "We couldn't read that answer aloud."));
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!isBrowserSpeechSynthesisSupported()) {
      toast.error("Your browser doesn't support speech playback. Add a Gemini key in Learn settings for AI voice.");
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(cleaned);
    utterance.onend = () => setPlaying(false);
    utterance.onerror = () => setPlaying(false);
    setPlaying(true);
    window.speechSynthesis.speak(utterance);
  };

  return (
    <span className="inline-flex items-center gap-1">
      <button
        type="button"
        onClick={() => void toggle()}
        disabled={busy}
        className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-semibold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
        aria-label={playing ? "Stop reading answer" : "Listen to answer"}
      >
        {busy ? (
          <Loader2 className="h-3 w-3 animate-spin" />
        ) : playing ? (
          <Square className="h-3 w-3 fill-current text-primary" />
        ) : (
          <Volume2 className="h-3 w-3" />
        )}
        <span>{busy ? "Loading..." : playing ? "Stop" : "Listen"}</span>
      </button>
      {audioUrl && (
        <audio
          ref={audioRef}
          src={audioUrl}
          onEnded={() => setPlaying(false)}
          className="hidden"
          aria-hidden="true"
        />
      )}
    </span>
  );
}

// ================================================================ DictateButton (Note editor & AI composer)

export function DictateButton({
  onTranscript,
  disabled,
  compact = false,
  label = "Dictate",
}: {
  onTranscript: (text: string) => void;
  disabled?: boolean;
  compact?: boolean;
  label?: string;
}) {
  const { data: settingsData } = useAiSettings();
  const settings = settingsData?.data.settings;
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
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
    const engine = settings?.audio.sttEngine ?? "browser";
    const aiEngine: "gemini" | "openai" | null =
      engine === "gemini" && settings?.providers.gemini.hasKey
        ? "gemini"
        : engine === "openai" && settings?.providers.openai.hasKey
          ? "openai"
          : null;

    if (aiEngine === null) {
      if (!isBrowserSpeechRecognitionSupported()) {
        toast.error(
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
      recognition.onerror = () => {
        setRecording(false);
        recognitionRef.current = null;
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

    // Gemini mic recording via MediaRecorder -> POST /learn/audio/stt
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      toast.error("Microphone recording isn't available in this browser.");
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
            model: aiEngine === "openai" ? settings?.audio.openaiSttModel : settings?.audio.sttModel,
          });
          if (res.data.text) onTranscript(res.data.text);
        } catch (err) {
          toast.error(getErrorMessage(err, "We couldn't transcribe that recording."));
        } finally {
          setTranscribing(false);
        }
      };
      setRecording(true);
      recorder.start();
    } catch {
      toast.error("Microphone permission was denied.");
    }
  };

  if (compact) {
    return (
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
    );
  }

  return (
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

  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);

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
      ? (settings?.audio.openaiSttModel ?? "gpt-4o-mini-transcribe")
      : (settings?.audio.sttModel ?? "gemini-3.5-transcribe");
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
  };

  useEffect(() => {
    if (!open) {
      stopMic();
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, [open]);

  const appendTranscript = (piece: string) => {
    const clean = piece.trim();
    if (!clean) return;
    setTranscript((prev) => (prev.trim() ? `${prev.trim()}\n\n${clean}` : clean));
  };

  const handleToggleRecord = async () => {
    if (recording) {
      stopMic();
      return;
    }
    if (engine === "browser") {
      if (!isBrowserSpeechRecognitionSupported()) {
        toast.error("Live browser dictation isn't supported in this browser. Switch to Gemini AI or upload an audio file.");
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
      recognition.onerror = () => {
        setRecording(false);
        recognitionRef.current = null;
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

    if ((engine === "gemini" && !hasGeminiKey) || (engine === "openai" && !hasOpenAiKey)) {
      toast.error(`Add your ${LEARN_AUDIO_ENGINE_LABELS[engine]} API key in Learn settings first.`);
      return;
    }
    const aiEngine: "gemini" | "openai" = engine === "openai" ? "openai" : "gemini";
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      toast.error("Microphone recording isn't available here. Upload an audio file instead.");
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
            fileName: "voice-note.webm",
            engine: aiEngine,
            model: sttModel,
            language: language.trim() || undefined,
          });
          appendTranscript(res.data.text);
          toast.success("Audio transcribed.");
        } catch (err) {
          toast.error(getErrorMessage(err, "We couldn't transcribe that recording."));
        } finally {
          setTranscribing(false);
        }
      };
      setRecording(true);
      recorder.start();
    } catch {
      toast.error("Microphone permission was denied.");
    }
  };

  const handleAudioFileUpload = async (file: File) => {
    if (!hasAnySttKey) {
      toast.error("Uploading audio files for transcription uses your Gemini or OpenAI key in Learn settings.");
      return;
    }
    if (file.size > LEARN_STT_AUDIO_MAX_BYTES) {
      toast.error("Audio files can be at most 20 MB.");
      return;
    }
    const fileEngine: "gemini" | "openai" =
      engine === "openai" && hasOpenAiKey
        ? "openai"
        : engine === "gemini" && hasGeminiKey
          ? "gemini"
          : hasGeminiKey
            ? "gemini"
            : "openai";
    const fileModel =
      fileEngine === engine
        ? sttModel
        : fileEngine === "openai"
          ? (settings?.audio.openaiSttModel ?? "gpt-4o-mini-transcribe")
          : (settings?.audio.sttModel ?? "gemini-3.5-transcribe");

    setTranscribing(true);
    try {
      const res = await requestLearnStt({
        file,
        fileName: file.name,
        engine: fileEngine,
        model: fileModel,
        language: language.trim() || undefined,
      });
      appendTranscript(res.data.text);
      if (!title.trim()) {
        setTitle(file.name.replace(/\.[^.]+$/, "").slice(0, LEARN_DOCUMENT_TITLE_MAX_LENGTH));
      }
      toast.success("Audio transcribed into note draft.");
    } catch (err) {
      toast.error(getErrorMessage(err, "We couldn't transcribe that audio file."));
    } finally {
      setTranscribing(false);
    }
  };

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = voiceNoteFormSchema.safeParse({ title, language, transcript });
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message ?? "Please check your voice note fields.");
      return;
    }
    const cleanTitle = parsed.data.title || "Voice note";
    const cleanTranscript = parsed.data.transcript;
    const html = transcriptToNoteHtml(cleanTranscript);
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
          toast.error("Create a shelf first.");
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
      toast.error(getErrorMessage(err, "We couldn't save that voice note."));
    }
  };

  const saving = createNote.isPending || createClassNote.isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New voice note</DialogTitle>
          <DialogDescription>
            Dictate with your microphone or upload an audio clip to transcribe and save as an editable note.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSaveNote(e)} className="space-y-4">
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
              <Select value={sttModel} onValueChange={setSttModelOverride}>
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

              <Label
                htmlFor="voice-note-audio-file"
                className={cn(
                  "inline-flex h-8 cursor-pointer items-center gap-1.5 border bg-background px-2.5 text-xs font-bold transition-colors hover:bg-accent",
                  (!hasAnySttKey || transcribing) && "cursor-not-allowed opacity-50",
                )}
                title={
                  hasAnySttKey
                    ? "Upload audio file to transcribe with AI"
                    : "Add a Gemini or OpenAI key in Learn settings to transcribe audio files"
                }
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
                disabled={!hasAnySttKey || transcribing}
                onChange={(e) => {
                  const picked = e.target.files?.[0];
                  if (picked) void handleAudioFileUpload(picked);
                  e.target.value = "";
                }}
              />
            </div>
          </div>

          {!hasAnySttKey && (
            <p className="text-xs text-muted-foreground">
              Want audio file transcription or AI speech-to-text?{" "}
              <Link href="/learn/settings" className="font-semibold text-primary hover:underline">
                Add your Gemini or OpenAI key in Learn settings
              </Link>
              .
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
                placeholder="e.g. Irrigation field notes"
                maxLength={LEARN_DOCUMENT_TITLE_MAX_LENGTH}
              />
            </div>
            {!classId && shelves && shelves.length > 0 ? (
              <div className="space-y-1">
                <Label htmlFor="voice-note-shelf" className="text-xs">
                  Shelf
                </Label>
                <Select value={effectiveShelfId} onValueChange={setShelfId}>
                  <SelectTrigger id="voice-note-shelf" aria-label="Shelf">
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
            ) : (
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
            )}
          </div>

          <div className="space-y-1">
            <Label htmlFor="voice-note-transcript" className="text-xs">
              Transcript
            </Label>
            <Textarea
              id="voice-note-transcript"
              rows={6}
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              placeholder={
                transcribing
                  ? "Transcribing audio..."
                  : recording
                    ? "Listening... speak clearly."
                    : "Record with your mic, upload an audio file, or edit the transcript here..."
              }
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || transcribing || !transcript.trim()} className="font-bold">
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save as note
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
