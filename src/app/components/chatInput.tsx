"use client";

import type { ChatMode } from "@/app/components/conversation/types";
import { useEffect, useRef, useState, useCallback } from "react";
import { useToast } from "./Toast";
import { Plus, Upload, Globe, BookOpen, Settings, X, Slash, Mic, MicOff, AudioLines, ArrowRight, ArrowUp, Square, Loader2, Paperclip, AtSign, FileText, MessageSquareText, Camera } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import AttachmentChip from "./AttachmentChip";
import Link from "next/link";
import { callBrowser, useBrowserBridge } from "@/lib/browserBridge";
import { isExtensionOutdated } from "@/lib/browserExtension";
import { markBrowserFile } from "@/lib/browserExtension";
import { panelSuggestions } from "@/lib/panelSuggestions";
import QuoteCards from "./QuoteCards";
import QueuedMessages, { type QueuedItem } from "./QueuedMessages";
import DragOverlay from "./DragOverlay";
import ContextUsageCircle from "./ContextUsageCircle";
import ModeToggle from "./ModeToggle";
import { useChatModeOptional } from "@/app/contexts/ChatModeContext";
import ModelSelector from "./conversation/ModelSelector";
import WorkingFolderPicker from "./conversation/WorkingFolderPicker";
import { isCliModelId } from "@/lib/providers";
import VoiceWaveform from "./VoiceWaveform";
import {
  activeCommandQuery,
  matchCommands,
  type SlashCommand,
} from "@/lib/commands";
import { useVoiceDictation } from "@/lib/useVoiceDictation";
import { HOLD_MS, isHoldPress } from "@/lib/talk";
import type { QuoteCard } from "@/lib/utils/quoteReply";
import { findMentionQuery, formatSize, matchMentionFiles } from "@/lib/utils/fileMentions";
import { useApps } from "@/app/hooks/useApps";
import AppSuggestPopover, { suggestLabel } from "./AppSuggestPopover";

/** Max composer height before it starts scrolling. */
const MAX_INPUT_HEIGHT = 200;

interface ChatInputProps {
  /** The pane's mode. The sidebar and header toggles switch it. */
  mode: ChatMode;
  input: string;
  setInput: (value: string) => void;
  files: File[];
  setFiles: React.Dispatch<React.SetStateAction<File[]>>;
  isLoading: boolean;
  onSubmit: (e: React.FormEvent<HTMLFormElement>) => void | Promise<void>;
  onStop: () => void;
  kbId?: string;
  contextUsage?: {
    usedTokens: number;
    maxContextTokens: number;
    contextPercent: number;
  } | null;
  onContextClick?: () => void;
  isCompressed?: boolean;
  isCompressing?: boolean;
  compressFocus?: string;
  model: string;
  onModelChange: (modelId: string) => void;
  onOpenSettings: () => void;
  /** CLI-backed models only: folder the tool may read (chat) or edit (agent). */
  workingFolder?: string | null;
  onWorkingFolderChange?: (folder: string | null) => void;
  onKbToggle: () => void;
  searchProvider: "duckduckgo" | "tavily";
  onToggleSearchProvider: () => void;
  /** Suggested next message, shown as the placeholder while the box is empty. */
  suggestion?: string | null;
  onAcceptSuggestion?: () => void;
  quotes: QuoteCard[];
  onQuoteChange: (id: string, instruction: string) => void;
  onQuoteRemove: (id: string) => void;
  /** Cmd/Ctrl+Enter in a quote card: send just that card. */
  onSendQuote: (id: string) => void;
  /** A quote card's side-chat button. Left out where no side chat can open. */
  onQuoteSide?: (id: string) => void;
  /** The pill's mic added this card: start dictating into its instruction. */
  dictateQuoteId?: string | null;
  onDictateStarted?: () => void;
  /** Temporary chat: dashed composer and its own placeholder. */
  temporary?: boolean;
  conversationId: string;
  /** Working-folder paths picked with `@`; shown as chips. */
  mentions: string[];
  setMentions: React.Dispatch<React.SetStateAction<string[]>>;
  /** Kept and total lines for each `@` file that will be cut on send. */
  mentionCuts?: Record<string, { kept: number; total: number }>;
  /** Messages typed during a reply, shown as chips above the input. */
  queued?: QueuedItem[];
  /** The conversation has no messages yet; browser-panel prompts are only shown in this state. */
  isEmptyChat?: boolean;
  /** Enter or Queue during a reply: queue what is typed. */
  onQueue?: () => void;
  onQueueEdit?: (id: string, text: string) => void;
  onQueueRemove?: (id: string) => void;
  onQueueRetry?: (id: string) => void;
  /** Queued messages join a running reply only when the model has tools. */
  toolsAvailable?: boolean;
  /** Opens Talk mode. Left out where it cannot (side chats, sub-agents). */
  onTalk?: () => void;
  /** Talk mode is open: the Talk button shows it, and the dictation mic is off. */
  talkOpen?: boolean;
}

export default function ChatInput({
  mode,
  input,
  setInput,
  files,
  setFiles,
  isLoading,
  onSubmit,
  onStop,
  kbId,
  contextUsage,
  onContextClick,
  isCompressed,
  isCompressing,
  compressFocus,
  model,
  onModelChange,
  onOpenSettings,
  workingFolder,
  onWorkingFolderChange,
  onKbToggle,
  searchProvider,
  onToggleSearchProvider,
  suggestion,
  onAcceptSuggestion,
  quotes,
  onQuoteChange,
  onQuoteRemove,
  onSendQuote,
  onQuoteSide,
  dictateQuoteId,
  onDictateStarted,
  temporary,
  conversationId,
  mentions,
  setMentions,
  mentionCuts = {},
  queued = [],
  isEmptyChat = false,
  onQueue = () => {},
  onQueueEdit = () => {},
  onQueueRemove = () => {},
  onQueueRetry = () => {},
  toolsAvailable = true,
  onTalk,
  talkOpen = false,
}: ChatInputProps) {
  const modeCtx = useChatModeOptional();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const dragCounter = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [plusOpen, setPlusOpen] = useState(false);
  const reduceMotion = useReducedMotion();
  // False until the first paint is done, so nothing animates on load.
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSettled(true), 0);
    return () => clearTimeout(t);
  }, []);
  const popIn = !settled || reduceMotion ? false : { opacity: 0, scale: 0.6 };
  const [compressedDismissed, setCompressedDismissed] = useState(false);
  const plusRef = useRef<HTMLDivElement>(null);

  const inputRef = useRef(input);
  inputRef.current = input;

  // One dictation runs at a time. `voiceTarget` is where it writes: a quote card's id, or null for the main box.
  const [voiceTarget, setVoiceTarget] = useState<string | null>(null);
  const live = useRef({ quotes, onQuoteChange, setInput });
  useEffect(() => {
    live.current = { quotes, onQuoteChange, setInput };
  });
  const targetRef = useRef<string | null>(null);
  const { toast } = useToast();
  const { isListening, start: startVoice, stop: stopVoice, finish: finishVoice, isSupported: voiceSupported } =
    useVoiceDictation(
      useCallback((text: string) => {
        const add = (current: string) => current + (current && !current.endsWith(" ") ? " " : "") + text;
        const { quotes, onQuoteChange, setInput } = live.current;
        const card = quotes.find((q) => q.id === targetRef.current);
        if (card) onQuoteChange(card.id, add(card.instruction));
        else if (targetRef.current === null) setInput(add(inputRef.current));
      }, []),
      {
        onError: (code) => {
          if (code === "not-allowed" || code === "service-not-allowed") toast("Microphone blocked. Allow it in site settings", "error");
        },
      },
    );

  /** Mic of the main box (null) or of one card: starts, moves the target, or stops when it is already the target. */
  function dictateTo(id: string | null) {
    if (isListening && targetRef.current === id) {
      stopVoice();
      return;
    }
    const moving = isListening;
    targetRef.current = id;
    setVoiceTarget(id);
    // A restart drops words still in flight, so they don't land in the new target.
    if (moving) stopVoice();
    startVoice();
  }

  // Hold-to-talk. A press starts dictation at once; at release a press over HOLD_MS stops it (finish keeps the last words),
  // a shorter one is a click and leaves it on. Pressing while already on is a click that stops it.
  const press = useRef<{ at: number; wasOn: boolean } | null>(null);
  const [holding, setHolding] = useState(false);
  const holdTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const micRef = useRef<HTMLButtonElement>(null);
  const micOn = isListening && voiceTarget === null;
  const latest = useRef({ dictateTo, stopVoice, finishVoice, micOn });
  useEffect(() => {
    latest.current = { dictateTo, stopVoice, finishVoice, micOn };
  });
  /** `up`: the pointer was released on the button. Otherwise it left, was cancelled, or the window lost focus. */
  const endPress = useCallback((up: boolean, pointerId?: number) => {
    const p = press.current;
    if (!p) return;
    press.current = null;
    clearTimeout(holdTimer.current);
    setHolding(false);
    if (pointerId !== undefined) {
      try { micRef.current?.releasePointerCapture(pointerId) } catch { }
    }
    const { stopVoice, finishVoice } = latest.current;
    if (p.wasOn) {
      if (up) stopVoice();
    } else if (!up || isHoldPress(Date.now() - p.at)) finishVoice();
  }, []);
  useEffect(() => {
    const blur = () => endPress(false);
    window.addEventListener("blur", blur);
    return () => window.removeEventListener("blur", blur);
  }, [endPress]);

  // Ctrl+Shift+Space held while focus is in this composer: the same hold-to-talk. Key repeat is ignored.
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!voiceSupported || talkOpen || isLoading) return;
    let held = false;
    const down = (e: KeyboardEvent) => {
      if (e.code !== "Space" || !e.ctrlKey || !e.shiftKey || e.metaKey || e.altKey || !formRef.current?.contains(document.activeElement)) return;
      e.preventDefault();
      if (e.repeat || held || latest.current.micOn) return;
      held = true;
      latest.current.dictateTo(null);
    };
    const up = (e: KeyboardEvent) => {
      if (!held || (e.code !== "Space" && e.key !== "Control" && e.key !== "Shift")) return;
      held = false;
      latest.current.finishVoice();
    };
    document.addEventListener("keydown", down);
    document.addEventListener("keyup", up);
    return () => {
      document.removeEventListener("keydown", down);
      document.removeEventListener("keyup", up);
    };
  }, [voiceSupported, talkOpen, isLoading]);

  // The target card was removed or sent: stop listening.
  useEffect(() => {
    if (isListening && voiceTarget !== null && !quotes.some((q) => q.id === voiceTarget)) {
      stopVoice();
      targetRef.current = null;
    }
  }, [isListening, voiceTarget, quotes, stopVoice]);

  // The selection pill's mic added a card.
  useEffect(() => {
    if (!dictateQuoteId || !quotes.some((q) => q.id === dictateQuoteId)) return;
    onDictateStarted?.();
    // Talk mode owns the recognizer while it is open: the card is added, but nothing is dictated into it.
    if (voiceSupported && !talkOpen) dictateTo(dictateQuoteId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dictateQuoteId, quotes]);

  // Prompts from apps that declare `suggest`. While the popover is open the slash and @ menus stay closed.
  const suggestApps = useApps().apps.filter((a) => a.suggest);
  const [suggestOpen, setSuggestOpen] = useState(false);
  function closeSuggest(refocus: boolean) {
    setSuggestOpen(false);
    if (refocus) textareaRef.current?.focus();
  }

  const cmdQuery = activeCommandQuery(input);
  const cmdMatches: SlashCommand[] = cmdQuery !== null ? matchCommands(cmdQuery) : [];
  const [cmdIndex, setCmdIndex] = useState(0);
  const [cmdDismissed, setCmdDismissed] = useState<string | null>(null);
  const showCommands =
    !suggestOpen &&
    cmdQuery !== null &&
    cmdQuery !== cmdDismissed &&
    cmdMatches.length > 0;

  useEffect(() => {
    setCmdIndex((i) => (i >= cmdMatches.length ? 0 : i));
  }, [cmdMatches.length]);

  // `@` picks a file from the working folder. Only with a folder; the slash menu wins when both match.
  const [caret, setCaret] = useState(0);
  const mentionQuery = workingFolder ? findMentionQuery(input, caret) : null;
  const mentionKey = mentionQuery ? `${mentionQuery.start}:${mentionQuery.query}` : null;
  const [mentionDismissed, setMentionDismissed] = useState<string | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const showMentions = !suggestOpen && mentionQuery !== null && mentionKey !== mentionDismissed && !showCommands;
  // The list belongs to one chat and folder. It is fetched when the picker first opens, and again after a failure.
  const listKey = `${conversationId}|${workingFolder ?? ""}`;
  const [folderList, setFolderList] = useState<{ key: string; status: "ready" | "error"; files: { path: string; size: number }[] } | null>(null);
  const listingKeyRef = useRef<string | null>(null);
  const list = folderList?.key === listKey ? folderList : null;
  const mentionMatches =
    showMentions && mentionQuery && list?.status === "ready" ? matchMentionFiles(list.files, mentionQuery.query) : [];
  const activeMention = mentionIndex < mentionMatches.length ? mentionIndex : 0;

  useEffect(() => {
    if (!showMentions || listingKeyRef.current === listKey) return;
    listingKeyRef.current = listKey;
    fetch(`/api/conversations/${conversationId}/files`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => setFolderList({ key: listKey, status: "ready", files: d.files }))
      .catch(() => {
        listingKeyRef.current = null;
        setFolderList({ key: listKey, status: "error", files: [] });
      });
  }, [showMentions, listKey, conversationId]);

  // After a pick the text changes, and React would move the caret to the end. Put it back here.
  const caretAfterPick = useRef<number | null>(null);
  useEffect(() => {
    const el = textareaRef.current;
    if (caretAfterPick.current === null || !el) return;
    el.setSelectionRange(caretAfterPick.current, caretAfterPick.current);
    caretAfterPick.current = null;
  }, [input]);

  function pickMention(path: string) {
    if (!mentionQuery) return;
    const pos = mentionQuery.start;
    setInput(input.slice(0, pos) + input.slice(caret));
    setCaret(pos);
    setMentions((prev) => (prev.includes(path) ? prev : [...prev, path]));
    caretAfterPick.current = pos;
    textareaRef.current?.focus();
  }

  /** A prompt from an app goes in at the caret (replacing a selection). It is only inserted, never sent. */
  function insertSuggestion(text: string) {
    // The latest text and caret, not this render's: a fill resolves later, and the user may have typed since.
    const current = inputRef.current;
    const el = textareaRef.current;
    const start = Math.min(el ? el.selectionStart : current.length, current.length);
    const end = Math.min(el ? el.selectionEnd : start, current.length);
    setInput(current.slice(0, start) + text + current.slice(end));
    setCaret(start + text.length);
    caretAfterPick.current = start + text.length;
    closeSuggest(false);
    focusTextarea();
  }

  const applyCommand = useCallback(
    (cmd: SlashCommand) => {
      setInput(`/${cmd.name} `);
    },
    [setInput],
  );

  const addFiles = useCallback(
    (incoming: File[]) => {
      setFiles((prev) => {
        const merged = [...prev];
        incoming.forEach((file) => {
          const exists = merged.some(
            (f) =>
              f.name === file.name &&
              f.size === file.size &&
              f.lastModified === file.lastModified,
          );
          if (!exists) {
            merged.push(file);
          }
        });
        return merged;
      });
    },
    [setFiles],
  );

  const removeFile = useCallback(
    (index: number) => {
      setFiles((prev) => prev.filter((_, i) => i !== index));
    },
    [setFiles],
  );

  // In the Orrery browser panel: attach a picture of the visible tab, through the same path as any picked image.
  const { connected: inBrowserPanel, tab, version: extensionVersion } = useBrowserBridge();
  const [shooting, setShooting] = useState(false);
  const takeScreenshot = useCallback(async () => {
    setShooting(true);
    try {
      const { dataUrl } = await callBrowser<{ dataUrl: string }>("screenshot");
      // Decoded in place: connect-src has no `data:`, so fetch(dataUrl) is blocked.
      const bytes = Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(",") + 1)), (c) => c.charCodeAt(0));
      addFiles([markBrowserFile(new File([bytes], `screenshot-${Date.now()}.png`, { type: "image/png", lastModified: Date.now() }))]);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't take a screenshot", "error");
    } finally {
      setShooting(false);
    }
  }, [addFiles, toast]);

  const handleFileSelect = useCallback(() => {
    fileInputRef.current?.click();
    setPlusOpen(false);
  }, []);

  const handleFileChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const selected = Array.from(e.target.files || []);
      addFiles(selected);
      e.target.value = "";
    },
    [addFiles],
  );

  const handleDragEnter = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    dragCounter.current += 1;
    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      setIsDragging(true);
    }
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    dragCounter.current -= 1;
    if (dragCounter.current === 0) setIsDragging(false);
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      dragCounter.current = 0;
      setIsDragging(false);
      const dropped = Array.from(e.dataTransfer.files);
      addFiles(dropped);
    },
    [addFiles],
  );

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (plusRef.current && !plusRef.current.contains(e.target as Node)) {
        setPlusOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const canSubmit = input.trim() || files.length > 0 || mentions.length > 0 || quotes.length > 0;
  const showSuggestion = Boolean(suggestion && !input && !isLoading && onAcceptSuggestion);
  const visiblePanelSuggestions =
    inBrowserPanel && isEmptyChat && !input && !isLoading ? panelSuggestions(tab) : [];

  // The textarea is disabled while a reply runs, so a focus request made then waits for the reply to end.
  const wantFocusRef = useRef(false);
  useEffect(() => {
    if (isLoading || !wantFocusRef.current) return;
    wantFocusRef.current = false;
    if (document.activeElement === document.body) textareaRef.current?.focus();
  }, [isLoading]);

  function focusTextarea() {
    const el = textareaRef.current;
    if (el?.disabled) wantFocusRef.current = true;
    else el?.focus();
  }

  function sendPanelSuggestion(prompt: string) {
    setInput(prompt);
    requestAnimationFrame(() => formRef.current?.requestSubmit());
  }

  function submitFromKey(e: React.KeyboardEvent) {
    e.preventDefault();
    if (isLoading) {
      // Holding Enter queues once.
      if (!e.repeat) onQueue();
      return;
    }
    if (canSubmit) {
      wantFocusRef.current = true;
      onSubmit(e as any);
    }
  }

  // Resize on value change rather than onInput, so it also shrinks back after
  // send and still grows for voice dictation and slash-command completion.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    const prev = el.offsetHeight;
    el.style.transition = "none";
    el.style.height = "auto";
    const next = Math.min(el.scrollHeight, MAX_INPUT_HEIGHT);
    if (settled && !reduceMotion && prev && prev !== next) {
      // Start from the old height, then let the new one ease in.
      el.style.height = `${prev}px`;
      void el.offsetHeight;
      el.style.transition = "height 120ms ease-out";
    }
    el.style.height = `${next}px`;
    // settled is read, not a trigger: only a change of text resizes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [input]);

  return (
    <>
      <DragOverlay isVisible={isDragging} fileCount={files.length} />

      <div className="glass-nav chat-composer-container px-4 py-3">
        {isCompressing && (
          <div className="mb-3 flex items-center gap-2 text-sm text-[var(--foreground)]">
            <Loader2 size={14} aria-hidden className="animate-spin motion-reduce:animate-none text-amber-400" />
            {compressFocus
              ? `Compressing chat, keeping "${compressFocus.length > 40 ? `${compressFocus.slice(0, 40)}…` : compressFocus}"…`
              : "Compressing chat…"}
          </div>
        )}

        {isCompressed && !compressedDismissed && (
          <div className="mb-3 p-3 rounded-[var(--glass-radius-md)] glass-card border border-emerald-900/50">
            <div className="flex items-center gap-2 text-emerald-300 text-sm">
              <span className="flex-shrink-0">✦</span>
              <span className="flex-1">Session compressed — using summary for context. Full history preserved.</span>
              <button
                onClick={() => setCompressedDismissed(true)}
                className="flex-shrink-0 rounded p-0.5 text-emerald-500 hover:text-emerald-300 hover:bg-emerald-900/50 transition-colors"
                aria-label="Dismiss"
              >
                <X size={14} />
              </button>
            </div>
          </div>
        )}

        {/* Composer tray: what stacks above the input. Status rows above stay put; this part scrolls. */}
        {(queued.length > 0 || quotes.length > 0 || files.length > 0 || mentions.length > 0) && (
          <div className="mb-3 max-h-[min(30dvh,240px)] space-y-2 overflow-y-auto">
            <QueuedMessages
              items={queued}
              toolsAvailable={toolsAvailable}
              onEdit={onQueueEdit}
              onRemove={onQueueRemove}
              onRetry={onQueueRetry}
              focusTextarea={focusTextarea}
            />
            <QuoteCards
              quotes={quotes}
              onChange={onQuoteChange}
              onRemove={onQuoteRemove}
              onSendOne={(id) => {
                wantFocusRef.current = true; // the card leaves, and the textarea is disabled until the reply ends
                onSendQuote(id);
              }}
              onSendAll={submitFromKey}
              focusTextarea={focusTextarea}
              busy={isLoading}
              listeningId={isListening ? voiceTarget : null}
              onDictate={voiceSupported && !talkOpen ? dictateTo : undefined}
              onSideChat={onQuoteSide}
            />
            {(files.length > 0 || mentions.length > 0) && (
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                  <Paperclip size={11} /> Files ({files.length + mentions.length})
                  <button
                    type="button"
                    onClick={() => {
                      setFiles([]);
                      setMentions([]);
                    }}
                    className="focus-ring ml-auto rounded-[var(--glass-radius-sm)] px-1 hover:text-[var(--foreground)]"
                  >
                    Clear all
                  </button>
                </div>
                <div role="list" aria-label="Files" className="flex flex-wrap gap-2">
                  {files.map((file, index) => (
                    <ChipIn key={`${file.name}-${file.size}-${index}`} animate={settled && !reduceMotion}>
                      <AttachmentChip file={file} onRemove={() => removeFile(index)} />
                    </ChipIn>
                  ))}
                  {mentions.map((path) => {
                    const cut = mentionCuts[path];
                    const modelName = model.split("/").pop() || model;
                    return (
                      <ChipIn key={`@${path}`} animate={settled && !reduceMotion}>
                      <AttachmentChip
                        file={{ name: path }}
                        note={
                          cut && {
                            text: `Trimmed to fit ${modelName}: ${cut.total === 1 ? "part of the only line" : `${cut.kept} of ${cut.total} lines`} sent`,
                            title: cut.total === 1 ? "Only part of this line fits this model" : `Only the first ${cut.kept} of ${cut.total} lines fit this model`,
                          }
                        }
                        onRemove={() => setMentions((prev) => prev.filter((p) => p !== path))}
                      />
                      </ChipIn>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Outside the form (its inputs must never submit it); the 0-height anchor sits on the form's top edge. */}
        {suggestOpen && suggestApps.length > 0 && (
          <div className="relative">
            <AppSuggestPopover apps={suggestApps} label={suggestLabel(suggestApps)} onInsert={insertSuggestion} onClose={closeSuggest} />
          </div>
        )}

        {inBrowserPanel && isExtensionOutdated(extensionVersion) && (
          <p className="mb-2 px-1 text-[11px] text-zinc-500" data-testid="extension-update">
            <Link href="/settings/extension" target="_top" className="underline hover:text-zinc-400">Extension update available</Link>
          </p>
        )}

        {visiblePanelSuggestions.length > 0 && (
          <div className="mb-2 space-y-1.5" data-testid="panel-suggestions">
            <p className="truncate px-1 text-[11px] text-zinc-500" title={tab?.title}>
              Reading: <span className="text-zinc-400">{tab?.title}</span>
            </p>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Suggested prompts for this page">
              {visiblePanelSuggestions.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => sendPanelSuggestion(prompt)}
                  className="focus-ring rounded-full glass-button px-2.5 py-1 text-xs text-zinc-300 transition hover:text-[var(--foreground)]"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        )}

        <form
          ref={formRef}
          onSubmit={onSubmit}
          onDragEnter={handleDragEnter}
          onDragLeave={handleDragLeave}
          onDragOver={handleDragOver}
          onDrop={handleDrop}
          data-testid="chat-composer-form"
          className={`
            chat-composer-form relative flex flex-col gap-1 rounded-[var(--glass-radius-xl)] glass px-3 pt-2 pb-2 transition-all duration-200
            ${
              isDragging
                ? "shadow-[var(--glass-shadow-glow)] border-[var(--glass-accent)]"
                : ""
            }
            ${temporary ? "border-dashed! border-[var(--glass-border-strong)]!" : ""}
          `}
        >
          {showMentions && (
            <div className="absolute bottom-full left-0 right-0 mb-2 max-h-72 overflow-y-auto rounded-[var(--glass-radius-md)] glass-panel shadow-2xl z-50">
              <div className="flex items-center gap-1.5 border-b border-[var(--glass-border)] px-3 py-1.5 text-[11px] text-zinc-500">
                <AtSign size={11} /> Files in {workingFolder?.split("/").pop()} · ↑↓ to navigate · Tab/Enter to select
              </div>
              {list?.status === "error" ? (
                <div className="px-3 py-2 text-xs text-zinc-400">Couldn&apos;t list files</div>
              ) : list?.status !== "ready" ? (
                <div className="flex items-center gap-2 px-3 py-2 text-xs text-zinc-400">
                  <Loader2 size={12} aria-hidden className="animate-spin motion-reduce:animate-none" /> Loading files…
                </div>
              ) : mentionMatches.length === 0 ? (
                <div className="px-3 py-2 text-xs text-zinc-400">No files match &quot;{mentionQuery?.query}&quot;</div>
              ) : (
                mentionMatches.map(({ path, size }, i) => (
                  <button
                    key={path}
                    type="button"
                    onMouseEnter={() => setMentionIndex(i)}
                    onClick={() => pickMention(path)}
                    className={`focus-ring flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition ${
                      i === activeMention ? "bg-[var(--glass-bg-hover)]" : "hover:bg-[var(--glass-bg-hover)]"
                    }`}
                  >
                    <FileText size={14} aria-hidden className="shrink-0 text-zinc-500" />
                    <span className="truncate text-[var(--foreground)]">{path.slice(path.lastIndexOf("/") + 1)}</span>
                    {path.includes("/") && (
                      <span className="min-w-0 truncate text-xs text-zinc-400">{path.slice(0, path.lastIndexOf("/"))}</span>
                    )}
                    <span className="ml-auto shrink-0 font-mono text-[11px] text-zinc-400">{formatSize(size)}</span>
                  </button>
                ))
              )}
            </div>
          )}

          {showCommands && (
            <div className="absolute bottom-full left-0 right-0 mb-2 max-h-72 overflow-y-auto rounded-[var(--glass-radius-md)] glass-panel shadow-2xl z-50">
              <div className="flex items-center gap-1.5 border-b border-[var(--glass-border)] px-3 py-1.5 text-[11px] text-zinc-500">
                <Slash size={11} /> Commands · ↑↓ to navigate · Tab/Enter to select
              </div>
              {cmdMatches.map((cmd, i) => (
                <button
                  key={cmd.name}
                  type="button"
                  onMouseEnter={() => setCmdIndex(i)}
                  onClick={() => applyCommand(cmd)}
                  className={`flex w-full items-baseline gap-2 px-3 py-2 text-left transition ${
                    i === cmdIndex ? "bg-[var(--glass-bg-hover)]" : "hover:bg-[var(--glass-bg-hover)]"
                  }`}
                >
                  <span className="font-mono text-sm text-emerald-400 shrink-0">
                    {cmd.usage}
                  </span>
                  <span className="truncate text-xs text-zinc-400">
                    {cmd.description}
                  </span>
                  {cmd.kind === "action" && (
                    <span className="ml-auto shrink-0 rounded glass px-1.5 py-0.5 text-[10px] text-zinc-500">
                      action
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}

          {/* Row 1: the text. */}
          <div className="relative flex w-full min-w-0 flex-col">
            <textarea
              ref={textareaRef}
              aria-label="Message"
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                setCaret(e.target.selectionStart);
                setMentionIndex(0);
                setSuggestOpen(false);
              }}
              onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
              placeholder={
                isListening
                  ? ""
                  : suggestion && !input
                    ? suggestion
                  : temporary
                    ? "Temporary chat. Not saved after you leave."
                    : mode === "agent"
                    ? "Agent: can make changes without asking"
                    : mode === "ask"
                      ? isCliModelId(model) && !model.startsWith("claude-code/") ? "Agent: OpenCode and Codex can't ask before editing; read-only here" : "Agent: changes need your OK"
                      : mode === "plan"
                        ? "Describe the task. You'll get a plan to approve."
                        : "Message Orrery, or type / for commands"
              }
              className={`w-full resize-none bg-transparent text-sm text-[var(--foreground)] outline-none placeholder:text-zinc-500 placeholder:truncate disabled:opacity-50 py-1.5 overflow-y-auto ${showSuggestion ? "pr-7" : ""}`}
              rows={1}
              onKeyDown={(e) => {
                if (showMentions) {
                  if (e.key === "ArrowDown" && mentionMatches.length > 0) {
                    e.preventDefault();
                    setMentionIndex((i) => (i + 1) % mentionMatches.length);
                    return;
                  }
                  if (e.key === "ArrowUp" && mentionMatches.length > 0) {
                    e.preventDefault();
                    setMentionIndex((i) => (i - 1 + mentionMatches.length) % mentionMatches.length);
                    return;
                  }
                  if (e.key === "Tab" && mentionMatches.length > 0) {
                    e.preventDefault();
                    pickMention(mentionMatches[activeMention].path);
                    return;
                  }
                  // Enter picks, or does nothing while the list loads or matches nothing. It never sends.
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    if (mentionMatches.length > 0) pickMention(mentionMatches[activeMention].path);
                    return;
                  }
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setMentionDismissed(mentionKey);
                    return;
                  }
                }
                if (showCommands) {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setCmdIndex((i) => (i + 1) % cmdMatches.length);
                    return;
                  }
                  if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setCmdIndex((i) => (i - 1 + cmdMatches.length) % cmdMatches.length);
                    return;
                  }
                  if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
                    e.preventDefault();
                    applyCommand(cmdMatches[cmdIndex] ?? cmdMatches[0]);
                    return;
                  }
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setCmdDismissed(cmdQuery);
                    return;
                  }
                }
                if (e.key === "ArrowRight" && !input && suggestion && onAcceptSuggestion) {
                  e.preventDefault();
                  onAcceptSuggestion();
                  return;
                }
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  submitFromKey(e);
                }
              }}
              style={{
                minHeight: "36px",
                maxHeight: `${MAX_INPUT_HEIGHT}px`,
              }}
            />

            {/* Suggested next message: fill the box with it (→ key does the same). */}
            {showSuggestion && (
              <button
                type="button"
                tabIndex={-1}
                onClick={() => {
                  onAcceptSuggestion?.();
                  textareaRef.current?.focus();
                }}
                aria-label="Use suggestion"
                title="Use suggestion (→)"
                className="absolute right-2 top-2 text-zinc-500 hover:text-zinc-200 transition"
              >
                <ArrowRight size={14} />
              </button>
            )}

            <AnimatePresence>
              {isListening && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ type: "spring", stiffness: 400, damping: 30 }}
                  className="overflow-hidden w-full"
                >
                  <VoiceWaveform isActive={isListening} />
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {isLoading && (
            <p className="px-1 text-[11px] leading-tight text-zinc-500">Enter queues · the model sees it at its next step</p>
          )}

          {/* Row 2: tools on the left, model and send on the right. */}
          <div className="chat-composer-controls flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5" data-testid="chat-composer-controls">
          <div className="chat-composer-left flex min-w-0 items-center gap-1.5">
          <div className="chat-composer-plus relative shrink-0" ref={plusRef}>
            <button
              type="button"
              onClick={() => setPlusOpen(!plusOpen)}
              data-testid="composer-plus"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-zinc-400 transition hover:bg-[var(--glass-bg-hover)] hover:text-[var(--foreground)]"
              aria-label="Add files, web search, or knowledge base"
            >
              <Plus size={18} />
            </button>
            <AnimatePresence>
            {plusOpen && (
              <motion.div
                initial={reduceMotion ? false : { opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={reduceMotion ? undefined : { opacity: 0, transition: { duration: 0.1 } }}
                transition={{ duration: 0.15, ease: "easeOut" }}
                style={{ transformOrigin: "bottom left" }}
                className="absolute bottom-full left-0 mb-2 w-52 glass-panel rounded-[var(--glass-radius-md)] shadow-lg border border-[var(--glass-border)] z-50 overflow-hidden">
                <button
                  type="button"
                  onClick={handleFileSelect}
                  className="flex w-full items-center gap-3 px-4 py-3 text-sm text-zinc-200 hover:bg-[var(--glass-bg-hover)] transition"
                >
                  <Upload size={16} className="text-zinc-400" />
                  <span>Add files</span>
                  {files.length > 0 && (
                    <span className="ml-auto text-xs text-zinc-500">{files.length}</span>
                  )}
                </button>
                {onWorkingFolderChange && (
                  <div className="chat-compact-menu-item px-2 py-1.5">
                    <WorkingFolderPicker
                      conversationId={conversationId}
                      value={workingFolder ?? null}
                      onChange={onWorkingFolderChange}
                      disabled={isLoading}
                      className="flex h-8 w-full items-center gap-1.5 rounded-[var(--glass-radius-md)] glass-button px-2 text-xs text-zinc-300"
                    />
                  </div>
                )}
                {inBrowserPanel && (
                  <button
                    type="button"
                    onClick={() => {
                      setPlusOpen(false);
                      void takeScreenshot();
                    }}
                    disabled={isLoading || shooting}
                    className="chat-compact-menu-item flex w-full items-center gap-3 px-4 py-3 text-sm text-zinc-200 transition hover:bg-[var(--glass-bg-hover)] disabled:opacity-50"
                  >
                    {shooting ? <Loader2 size={16} className="animate-spin text-zinc-400" aria-hidden /> : <Camera size={16} className="text-zinc-400" aria-hidden />}
                    <span>Attach screenshot</span>
                  </button>
                )}
                {voiceSupported && (
                  <button
                    type="button"
                    onClick={() => {
                      setPlusOpen(false);
                      dictateTo(null);
                    }}
                    disabled={isLoading || talkOpen}
                    aria-label="Voice dictation"
                    aria-pressed={micOn}
                    className="chat-compact-menu-item flex w-full items-center gap-3 px-4 py-3 text-sm text-zinc-200 transition hover:bg-[var(--glass-bg-hover)] disabled:opacity-50"
                  >
                    {micOn ? <MicOff size={16} className="text-zinc-400" aria-hidden /> : <Mic size={16} className="text-zinc-400" aria-hidden />}
                    <span>{micOn ? "Stop dictation" : "Voice dictation"}</span>
                  </button>
                )}
                {voiceSupported && onTalk && (
                  <button
                    type="button"
                    onClick={() => {
                      setPlusOpen(false);
                      stopVoice();
                      onTalk();
                    }}
                    className="chat-compact-menu-item flex w-full items-center gap-3 px-4 py-3 text-sm text-zinc-200 transition hover:bg-[var(--glass-bg-hover)]"
                  >
                    <AudioLines size={16} className="text-zinc-400" aria-hidden />
                    <span>Talk mode</span>
                  </button>
                )}
                {suggestApps.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setPlusOpen(false);
                      setSuggestOpen(true);
                    }}
                    className="chat-compact-menu-item flex w-full items-center gap-3 px-4 py-3 text-sm text-zinc-200 transition hover:bg-[var(--glass-bg-hover)]"
                  >
                    <MessageSquareText size={16} className="text-zinc-400" aria-hidden />
                    <span>{suggestLabel(suggestApps)}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onToggleSearchProvider();
                    setPlusOpen(false);
                  }}
                  className="flex w-full items-center gap-3 px-4 py-3 text-sm text-zinc-200 hover:bg-[var(--glass-bg-hover)] transition"
                >
                  <Globe size={16} className={
                    searchProvider === "tavily" ? "text-emerald-400" : "text-zinc-400"
                  } />
                  <span>Web search</span>
                  <span className="ml-auto text-xs text-zinc-500">
                    {searchProvider === "tavily" ? "Tavily" : "DDG"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onOpenSettings();
                    setPlusOpen(false);
                  }}
                  className="flex w-full items-center gap-3 px-4 py-3 text-sm text-zinc-200 hover:bg-[var(--glass-bg-hover)] transition border-b border-[var(--glass-border)]"
                >
                  <Settings size={16} className="text-zinc-400" />
                  <span>Model settings</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (kbId) {
                      onKbToggle();
                    } else {
                      onOpenSettings();
                    }
                    setPlusOpen(false);
                  }}
                  className={`flex w-full items-center gap-3 px-4 py-3 text-sm transition ${
                    kbId
                      ? "text-blue-300 bg-blue-950/40 hover:bg-blue-900/40"
                      : "text-zinc-200 hover:bg-[var(--glass-bg-hover)]"
                  }`}
                >
                  <BookOpen size={16} className={kbId ? "text-blue-400" : "text-zinc-400"} />
                  <span>Knowledge base</span>
                  {kbId ? (
                    <span className="ml-auto text-xs text-blue-400">Active</span>
                  ) : (
                    <span className="ml-auto text-xs text-zinc-500">Off</span>
                  )}
                </button>
              </motion.div>
            )}
            </AnimatePresence>
          </div>

          {suggestApps.length > 0 && (
            <button
              type="button"
              data-suggest-trigger
              className="chat-composer-suggest-trigger flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs text-zinc-400 transition hover:bg-[var(--glass-bg-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--glass-accent-strong)] disabled:opacity-50 disabled:pointer-events-none"
              data-testid="composer-suggest-trigger"
              onClick={() => setSuggestOpen((o) => !o)}
              disabled={isLoading}
              aria-expanded={suggestOpen}
              title={`${suggestLabel(suggestApps)} from your apps`}
            >
              <MessageSquareText size={14} aria-hidden />
              {suggestLabel(suggestApps)}
            </button>
          )}

          <input
            ref={fileInputRef}
            type="file"
            multiple
            onChange={handleFileChange}
            className="hidden"
            accept="image/*,.pdf,.doc,.docx,.txt,.md"
          />

          {inBrowserPanel && (
            <button
              type="button"
              onClick={() => void takeScreenshot()}
              disabled={isLoading || shooting}
              data-testid="composer-camera"
              aria-label="Attach a screenshot of the tab"
              title="Attach a screenshot of the tab"
              className="chat-composer-camera flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-zinc-400 transition hover:bg-[var(--glass-bg-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--glass-accent-strong)] disabled:opacity-50 disabled:pointer-events-none"
            >
              {shooting ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Camera size={14} aria-hidden />}
            </button>
          )}

            {onWorkingFolderChange && (
              <div className="chat-composer-folder min-w-0">
                <WorkingFolderPicker
                  conversationId={conversationId}
                  value={workingFolder ?? null}
                  onChange={onWorkingFolderChange}
                  disabled={isLoading}
                  hint={
                    isCliModelId(model)
                      ? undefined
                      : workingFolder
                        ? `Working folder: ${workingFolder}. Type @ to attach a file from it.`
                        : "No working folder"
                  }
                />
              </div>
            )}
          </div>

          <div className="chat-composer-right ml-auto flex items-center gap-1.5">
            {contextUsage && (
              <ContextUsageCircle
                usedTokens={contextUsage.usedTokens}
                maxContextTokens={contextUsage.maxContextTokens}
                contextPercent={contextUsage.contextPercent}
                onClick={onContextClick}
                className="chat-context-wrap mr-0.5"
              />
            )}

            <div className="chat-composer-model min-w-0" data-testid="composer-model">
              <ModelSelector
                currentModel={model}
                onModelChange={onModelChange}
                onOpenSettings={onOpenSettings}
                disabled={isLoading}
                size="sm"
              />
            </div>

            {modeCtx && <div className="chat-composer-mode" data-testid="composer-mode"><ModeToggle mode={mode} onModeChange={modeCtx.setMode} toolsAvailable={modeCtx.modelCaps.toolsAvailable} /></div>}

            {voiceSupported && (
              <button
                ref={micRef}
                type="button"
                // Mouse and touch go through the pointer events; a keyboard click (detail 0) just toggles.
                onClick={(e) => {
                  if (e.detail === 0) dictateTo(null);
                }}
                onPointerDown={(e) => {
                  if (e.button !== 0 || press.current) return;
                  press.current = { at: Date.now(), wasOn: micOn };
                  try { e.currentTarget.setPointerCapture(e.pointerId) } catch { }
                  if (!micOn) {
                    dictateTo(null);
                    holdTimer.current = setTimeout(() => setHolding(true), HOLD_MS);
                  }
                }}
                onPointerUp={(e) => endPress(true, e.pointerId)}
                onPointerCancel={(e) => endPress(false, e.pointerId)}
                onPointerLeave={(e) => endPress(false, e.pointerId)}
                // Pointer capture keeps pointerleave from firing, so check the bounds while the pointer moves.
                onPointerMove={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) endPress(false, e.pointerId);
                }}
                onContextMenu={(e) => e.preventDefault()}
                disabled={isLoading || talkOpen}
                className={`chat-composer-voice flex h-8 w-8 shrink-0 touch-none select-none items-center justify-center rounded-full transition-all [-webkit-touch-callout:none] ${
                  micOn
                    ? "glass-button-primary text-white"
                    : "text-zinc-400 hover:bg-[var(--glass-bg-hover)] hover:text-[var(--foreground)]"
                } disabled:opacity-50`}
                style={micOn ? { animation: "mic-pulse 2s ease-in-out infinite" } : undefined}
                title={holding ? "Release to stop" : micOn ? "Stop dictation" : "Voice dictation"}
                aria-label={holding ? "Release to stop" : "Voice dictation"}
                aria-pressed={micOn}
              >
                {isListening && voiceTarget === null ? (
                  <Mic size={16} className="animate-pulse" />
                ) : isLoading ? (
                  <MicOff size={16} />
                ) : (
                  <Mic size={16} />
                )}
              </button>
            )}

            {voiceSupported && onTalk && (
              <button
                type="button"
                onClick={() => {
                  stopVoice();
                  onTalk();
                }}
                className={`chat-composer-voice flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-all ${
                  talkOpen ? "glass-button-primary text-white" : "text-zinc-400 hover:bg-[var(--glass-bg-hover)] hover:text-[var(--foreground)]"
                }`}
                title="Talk mode"
                aria-label="Talk mode"
                aria-expanded={talkOpen}
              >
                <AudioLines size={16} />
              </button>
            )}

            {isLoading ? (
              <>
                {input.trim() && (
                  <motion.button
                    type="button"
                    onClick={onQueue}
                    initial={popIn}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ duration: 0.15, ease: "easeOut" }}
                    className="flex h-8 items-center justify-center rounded-full glass-button px-3 text-xs font-medium text-[var(--foreground)]"
                  >
                    Queue
                  </motion.button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onStop();
                    // Stop puts the undelivered text back in the box; the cursor ends up at its end.
                    textareaRef.current?.focus();
                  }}
                  aria-label="Stop"
                  className="flex h-8 w-8 items-center justify-center rounded-full glass-button-danger text-red-200"
                >
                  <motion.span initial={popIn} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.15, ease: "easeOut" }} className="flex">
                    <Square size={12} fill="currentColor" aria-hidden />
                  </motion.span>
                </button>
              </>
            ) : (
              <button
                type="submit"
                disabled={!canSubmit}
                aria-label="Send"
                className="flex h-8 w-8 items-center justify-center rounded-full glass-button-primary text-white disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <motion.span initial={popIn} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.15, ease: "easeOut" }} className="flex">
                  <ArrowUp size={16} aria-hidden />
                </motion.span>
              </button>
            )}
          </div>
          </div>
        </form>
      </div>
    </>
  );
}

/** An attached file's chip fades and scales in; the wrapper is presentational so the list keeps its items. */
function ChipIn({ animate, children }: { animate: boolean; children: React.ReactNode }) {
  return (
    <motion.div
      role="presentation"
      initial={animate ? { opacity: 0, scale: 0.9 } : false}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.15, ease: "easeOut" }}
    >
      {children}
    </motion.div>
  );
}
