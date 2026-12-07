"use client";

import { Check, Copy, Edit, GitFork, Loader2, RotateCcw, Send, ThumbsUp, ThumbsDown, Trash2 } from "lucide-react";
import { createContext, useState, useCallback, useContext, useEffect, useRef } from "react";
import SendToMainButton from "@/app/components/sidechat/SendToMainButton";
import { formatAgo } from "@/lib/chat/sideChatLabels";
import { useCopied } from "@/app/hooks/useCopied";
import { useToast } from "@/app/components/Toast";

export interface AgentSendValue {
  /** The other open chats. Empty hides the "Send to…" menu. */
  targets: { id: string; title: string }[];
  send: (targetId: string, text: string) => void;
}

/** Set by the pane: tool-less models get a "Send to…" menu on replies (UX 2.14). */
export const AgentSendContext = createContext<AgentSendValue | null>(null);

interface MessageActionsProps {
  messageId?: string;
  isUser: boolean;
  isStreaming: boolean;
  content: string;
  createdAt?: Date | string;
  initialFeedback?: number | null;
  initialComment?: string | null;
  onEdit?: (messageId: string, content: string) => Promise<boolean>;
  onDelete?: (messageId: string) => Promise<void>;
  onFork?: (messageId: string) => Promise<void>;
  onStartEditing: () => void;
  onRegenerateMessage?: (messageId: string) => void;
  /** Side chat: only Copy, Send to main and the time, in a quieter row. */
  compact?: boolean;
  /** Compact: keep the row visible instead of showing it on hover. */
  pinned?: boolean;
  sendToMain?: { text: string; parentTitle: string; onSendToMain: (text: string) => void };
}

export default function MessageActions({
  messageId,
  isUser,
  isStreaming,
  content,
  createdAt,
  initialFeedback,
  initialComment,
  onEdit,
  onDelete,
  onFork,
  onStartEditing,
  onRegenerateMessage,
  compact = false,
  pinned = false,
  sendToMain,
}: MessageActionsProps) {
  const [feedback, setFeedback] = useState<number | null>(initialFeedback ?? null);
  const [comment, setComment] = useState(initialComment ?? "");
  const [feedbackLoading, setFeedbackLoading] = useState(false);
  const [feedbackError, setFeedbackError] = useState(false);
  const [forking, setForking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const { copied, copy } = useCopied();
  const { toast } = useToast();
  const [feedbackMenuOpen, setFeedbackMenuOpen] = useState(false);
  const feedbackMenuRef = useRef<HTMLDivElement>(null);
  const [sendMenuOpen, setSendMenuOpen] = useState(false);
  const sendMenuRef = useRef<HTMLDivElement>(null);
  const agentSend = useContext(AgentSendContext);

  useEffect(() => {
    if (!feedbackMenuOpen && !sendMenuOpen) return;
    function handleClickOutside(e: MouseEvent) {
      if (feedbackMenuRef.current && !feedbackMenuRef.current.contains(e.target as Node)) {
        setFeedbackMenuOpen(false);
      }
      if (sendMenuRef.current && !sendMenuRef.current.contains(e.target as Node)) {
        setSendMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [feedbackMenuOpen, sendMenuOpen]);

  /** True when the server stored it. */
  const handleFeedback = useCallback(async (rating: number, note?: string): Promise<boolean> => {
    if (!messageId || feedbackLoading) return false;
    setFeedbackLoading(true);
    setFeedbackError(false);
    let ok = false;
    try {
      const res = await fetch("/api/feedback", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messageId, rating, ...(note !== undefined ? { comment: note } : {}) }),
      });
      ok = res.ok;
      if (res.ok) {
        const data = await res.json();
        setFeedback(data.removed ? null : rating);
        if (data.removed) setComment("");
      }
    } catch {
    } finally {
      setFeedbackLoading(false);
    }
    if (!ok) {
      setFeedbackError(true);
      toast("Could not save your feedback", "error");
    }
    return ok;
  }, [messageId, feedbackLoading, toast]);

  const handleCopy = () => {
    void copy(isUser ? content : stripThinkTags(content));
  };

  const handleFork = async () => {
    if (!messageId || !onFork || forking) return;
    setForking(true);
    try {
      await onFork(messageId);
    } finally {
      setForking(false);
    }
  };

  const handleDelete = async () => {
    if (!messageId || !onDelete || deleting) return;
    setDeleting(true);
    try {
      await onDelete(messageId);
    } finally {
      setDeleting(false);
    }
  };

  if (!messageId || (isStreaming && !isUser)) return null;

  if (compact) {
    if (isUser) return null; // side chats show actions on replies only, like Claude's side panel
    const ago = createdAt ? formatAgo(createdAt) : "";
    return (
      <div
        className={`
          mt-1 flex select-none items-center gap-1 transition-opacity duration-150
          ${isUser ? "justify-end" : "justify-start"}
          ${pinned ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"}
        `}
      >
        <button
          type="button"
          onClick={handleCopy}
          title={copied ? "Copied" : "Copy"}
          aria-label="Copy message"
          className="focus-ring inline-flex h-7 min-w-7 items-center justify-center gap-1 px-1 rounded-[var(--glass-radius-sm)] text-zinc-500 transition hover:bg-[var(--glass-bg-hover)] hover:text-zinc-200"
        >
          {copied ? <Check size={16} className="text-[var(--ok-text)]" /> : <Copy size={16} />}
          {copied && <span className="text-xs text-[var(--ok-text)]">Copied</span>}
        </button>
        {!isUser && sendToMain && (
          <SendToMainButton text={sendToMain.text} parentTitle={sendToMain.parentTitle} onSendToMain={sendToMain.onSendToMain} />
        )}
        {ago && <span className="ml-1 text-xs text-zinc-500">{ago}</span>}
      </div>
    );
  }

  return (
    <div
      className={`
        mt-1.5 flex select-none items-center gap-1
        ${isUser ? "justify-end" : "justify-start"}
        opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100
        transition-opacity duration-150
      `}
    >
      {createdAt && (
        <span className="text-[10px] text-zinc-500 mr-1">
          {getRelativeTime(createdAt)}
        </span>
      )}

      {!isUser && messageId && (
        <div className="relative" ref={feedbackMenuRef}>
          <button
            type="button"
            onClick={() => setFeedbackMenuOpen((v) => !v)}
            disabled={feedbackLoading}
            title="Rate response"
            aria-label="Rate response"
            aria-haspopup="dialog"
            aria-expanded={feedbackMenuOpen}
            className="inline-flex items-center gap-1 px-2 py-1 text-xs glass-button rounded-[var(--glass-radius-sm)] transition text-zinc-400 hover:text-zinc-100"
          >
            {feedbackLoading ? <Loader2 size={12} className="animate-spin" /> : (
              <>
                <ThumbsUp size={12} className={feedback === 1 ? "text-emerald-400" : ""} />
                <ThumbsDown size={12} className={feedback === -1 ? "text-red-400" : ""} />
              </>
            )}
          </button>

          {feedbackMenuOpen && (
            <div role="dialog" aria-label="Rate response" className="absolute bottom-full left-0 mb-2 w-64 glass-panel-strong rounded-[var(--glass-radius-md)] shadow-lg border border-[var(--glass-border-strong)] z-[9999] overflow-hidden">
            <div role="menu">
              <button
                type="button"
                role="menuitemradio"
                aria-checked={feedback === 1}
                onClick={() => handleFeedback(1)}
                className="flex w-full items-center gap-3 px-4 py-3 text-sm text-[var(--foreground)] hover:bg-[var(--glass-bg-hover)] transition"
              >
                <ThumbsUp size={16} className={feedback === 1 ? "text-emerald-400" : ""} />
                <span>Good response</span>
              </button>
              <button
                type="button"
                role="menuitemradio"
                aria-checked={feedback === -1}
                onClick={() => handleFeedback(-1)}
                className="flex w-full items-center gap-3 px-4 py-3 text-sm text-[var(--foreground)] hover:bg-[var(--glass-bg-hover)] transition"
              >
                <ThumbsDown size={16} className={feedback === -1 ? "text-red-400" : ""} />
                <span>Bad response</span>
              </button>
            </div>
            {feedback !== null && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                // Closes only once saved: a failed save keeps the text and says so.
                void handleFeedback(feedback, comment).then((ok) => ok && setFeedbackMenuOpen(false));
              }}
              className="border-t border-[var(--glass-border-strong)] p-3 flex flex-col gap-2"
            >
              <textarea
                aria-label="Feedback comment"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                maxLength={1000}
                rows={2}
                placeholder="Add a note (optional)"
                className="w-full resize-none rounded-[var(--glass-radius-sm)] bg-transparent border border-[var(--glass-border)] px-2 py-1.5 text-xs text-[var(--foreground)] placeholder:text-zinc-500"
              />
              {feedbackError && <p role="alert" className="text-xs text-red-400">Could not save. Try again.</p>}
              <button type="submit" disabled={feedbackLoading} className="self-end glass-button rounded-[var(--glass-radius-sm)] px-3 py-1 text-xs text-zinc-300 hover:text-zinc-100">
                Save
              </button>
            </form>
            )}
            </div>
          )}
        </div>
      )}

      <button
        type="button"
        onClick={handleCopy}
        title={copied ? "Copied" : "Copy"}
        aria-label="Copy message"
        className="inline-flex items-center gap-1 px-2 py-1 text-xs text-zinc-400 hover:text-zinc-100 glass-button rounded-[var(--glass-radius-sm)] transition"
      >
        {copied ? <Check size={12} className="text-[var(--ok-text)]" /> : <Copy size={12} />}
        {copied && <span className="text-[10px] text-[var(--ok-text)]">Copied</span>}
      </button>

      {!isUser && messageId && agentSend && agentSend.targets.length > 0 && (
        <div className="relative" ref={sendMenuRef}>
          <button
            type="button"
            onClick={() => setSendMenuOpen((v) => !v)}
            title="Send to…"
            aria-label="Send to another chat"
            aria-expanded={sendMenuOpen}
            className="inline-flex items-center gap-1 px-2 py-1 text-xs text-zinc-400 hover:text-zinc-100 glass-button rounded-[var(--glass-radius-sm)] transition"
          >
            <Send size={12} />
          </button>
          {sendMenuOpen && (
            <div
              className="absolute bottom-full left-0 mb-2 w-56 glass-panel-strong rounded-[var(--glass-radius-md)] shadow-lg border border-[var(--glass-border-strong)] z-[9999] overflow-hidden"
            >
              {agentSend.targets.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  title={t.title}
                  onClick={() => {
                    setSendMenuOpen(false);
                    agentSend.send(t.id, stripThinkTags(content));
                  }}
                  className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-[var(--foreground)] hover:bg-[var(--glass-bg-hover)] transition"
                >
                  <Send size={14} className="shrink-0 text-zinc-400" />
                  <span className="truncate">{`Send to "${t.title}"`}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {onFork && messageId && (
        <button
          type="button"
          onClick={handleFork}
          disabled={forking}
          title="Fork from here"
          aria-label="Fork from here"
          className="focus-ring inline-flex items-center gap-1 px-2 py-1 text-xs text-zinc-400 hover:text-zinc-100 glass-button rounded-[var(--glass-radius-sm)] transition"
        >
          {forking ? <Loader2 size={12} className="animate-spin" /> : <GitFork size={12} />}
        </button>
      )}

      {!isUser && onRegenerateMessage && messageId && (
        <button
          type="button"
          onClick={() => onRegenerateMessage(messageId!)}
          title="Regenerate"
          aria-label="Regenerate message"
          className="inline-flex items-center gap-1 px-2 py-1 text-xs text-zinc-400 hover:text-zinc-100 glass-button rounded-[var(--glass-radius-sm)] transition"
        >
          <RotateCcw size={12} />
        </button>
      )}

      {isUser && onEdit && (
        <button
          type="button"
          onClick={onStartEditing}
          title="Edit"
          aria-label="Edit message"
          className="inline-flex items-center gap-1 px-2 py-1 text-xs text-zinc-400 hover:text-zinc-100 glass-button rounded-[var(--glass-radius-sm)] transition"
        >
          <Edit size={12} />
        </button>
      )}

      {onDelete && (
        <button
          type="button"
          onClick={handleDelete}
          disabled={deleting}
          title="Delete"
          aria-label="Delete message"
          className="inline-flex items-center gap-1 px-2 py-1 text-xs text-zinc-400 hover:text-red-400 glass-button rounded-[var(--glass-radius-sm)] transition"
        >
          {deleting ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
        </button>
      )}
    </div>
  );
}

export function getRelativeTime(date: Date | string): string {
  const now = Date.now();
  const then = new Date(date).getTime();
  const diffMs = now - then;
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  const diffMon = Math.floor(diffDay / 30);
  if (diffMon < 12) return `${diffMon}mo ago`;
  return `${Math.floor(diffMon / 12)}y ago`;
}

function stripThinkTags(text: string): string {
  if (!text) return text;
  return text
    .replace(/<think>[\s\S]*?<\/think>/g, "")
    .replace(/<think>[\s\S]*$/, "")
    .trim();
}
