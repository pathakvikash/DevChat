"use client";

import { useState } from "react";
import { ShieldQuestion } from "lucide-react";
import { motion } from "framer-motion";
import { FADE } from "@/lib/motion";
import { useToolAnswers } from "./ToolAnswers";
import { useFolders } from "@/app/hooks/useFolders";
import { isBridgeModel } from "@/lib/bridge/client";
import { needsTerminalConfirm } from "@/lib/bridge/shellTools";
import { desktopCardText } from "@/lib/teams/desktopCardText";
import { approvalDetails, approvalTitle, askedByUntrustedGate, CHAT_ALLOWABLE_TOOLS, hiddenRuns, showHidden } from "@/lib/utils/messageParts";

/** Past this many lines the block says how long it is. */
const LONG_BLOCK = 12;

/** Text with its invisible characters (direction marks, zero-width, control) written out and set apart. */
function Visible({ text }: { text: string }) {
  return (
    <>
      {hiddenRuns(text).map((r, n) =>
        r.hidden ? (
          <span key={n} title="Hidden character" className="rounded-sm bg-white/10 px-0.5 text-zinc-500">
            {r.text}
          </span>
        ) : (
          r.text
        ),
      )}
    </>
  );
}

/** Confirm each change (Agent mode): a tool call waits here for Allow or Deny. Shown only in the latest message. */
export default function ApprovalCard({
  toolName,
  approvalId,
  toolCallId,
  input,
  sendsOut,
}: {
  toolName: string;
  approvalId: string;
  toolCallId?: string;
  input: unknown;
  /** Set on a call that can send data out of a folder chat: it asks every time. */
  sendsOut?: { sendsOut?: boolean; folder?: string; desktop?: { origin?: string; role?: string; name?: string } };
}) {
  const answers = useToolAnswers();
  // Reads the shared folder answer; the chat's own picker already fetched it.
  const { noHostTools } = useFolders(false);
  const bridgeShell = approvalId.startsWith("cli-") && needsTerminalConfirm(toolName) && isBridgeModel(answers?.model) && noHostTools === true;
  const [showAll, setShowAll] = useState(false);
  // One answer per card: a double click, or a second click while the reply resumes, does nothing.
  const [answered, setAnswered] = useState(false);
  const title = approvalTitle(toolName, input, !!sendsOut?.sendsOut);
  const { block, lines, description, rest } = approvalDetails(toolName, input);
  // What the server read from the agent's desktop: the element (role and name) and the page it is on.
  const desktop = toolName.startsWith("desktop_") ? sendsOut?.desktop : undefined;
  // The action in plain words, from what the page shows (the model's own wording of the element is only a claim).
  const { sentence, renamed } = desktop ? desktopCardText(toolName, input, desktop) : { sentence: "", renamed: undefined };
  const answer = (approved: boolean, allowForChat = false) => {
    if (answered) return;
    setAnswered(true);
    answers?.answerApproval({ approvalId, toolName, approved, allowForChat, toolCallId, input });
  };
  const focus = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--glass-accent-strong)]";

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={FADE}
      role="group"
      aria-label={`Needs your OK: ${title}`}
      className="my-2 glass-card rounded-[var(--glass-radius-md)] border border-amber-900/50 overflow-hidden"
    >
      <div className="flex items-center gap-2 px-3 py-2 bg-[var(--glass-bg-elevated)] text-xs">
        <ShieldQuestion size={14} className="text-amber-400 shrink-0" />
        <span className="font-medium text-zinc-200 truncate">Needs your OK</span>
        <span className="ml-auto text-zinc-400 shrink-0">{sendsOut?.sendsOut ? "Sends data out" : "Confirm each change"}</span>
      </div>
      <div className="px-3 py-2">
        <p className="text-sm font-medium text-[var(--foreground)] break-words">{title}</p>
        {sendsOut?.sendsOut && (
          <p className="mt-0.5 text-xs text-zinc-400">
            {sendsOut.folder ? `This chat can read ${sendsOut.folder}.` : "This chat has read files from a working folder."} Check what is being sent before you allow it.
          </p>
        )}
        {desktop && sentence && (
          <p className="mt-0.5 text-sm text-zinc-100 break-words" data-testid="desktop-card-action">
            <Visible text={sentence} />
          </p>
        )}
        {desktop && renamed !== undefined && (
          <p className="mt-0.5 text-xs text-amber-300 break-words" data-testid="desktop-card-mismatch">
            Not the same name: the model called it &quot;<Visible text={renamed} />&quot;, the page shows &quot;<Visible text={desktop?.name ?? ""} />&quot;.
          </p>
        )}
        {desktop && (
          <p className="mt-0.5 text-xs text-zinc-300 break-words" data-testid="desktop-card-target">
            {desktop.name !== undefined && (
              <>
                {desktop.role ?? "element"} &quot;<Visible text={desktop.name} />&quot;{" "}
              </>
            )}
            on {desktop.origin ? <Visible text={desktop.origin} /> : "a page whose address is not known"}
          </p>
        )}
        {bridgeShell && <p className="mt-0.5 text-xs text-amber-300">Confirm this in the bridge&apos;s terminal.</p>}
        {block.length > 0 && lines > LONG_BLOCK && <p className="mt-1.5 text-xs text-zinc-400">{lines} lines</p>}
        {block.length > 0 && (
          <pre className="mt-1.5 max-h-64 overflow-auto rounded-sm text-xs font-mono text-zinc-200 whitespace-pre-wrap break-all">
            {block.map((l, n) => (
              <div
                key={n}
                className={l.tone === "add" ? "bg-emerald-500/10" : l.tone === "del" ? "bg-red-500/10" : l.tone === "muted" ? "text-zinc-400" : undefined}
              >
                <Visible text={l.text} />
              </div>
            ))}
          </pre>
        )}
        {description && (
          <p className="mt-1.5 text-xs text-zinc-400 whitespace-pre-wrap break-words">
            Model&apos;s description: <Visible text={description} />
          </p>
        )}
        {rest.length > 0 && (
          <dl className="mt-1.5 max-h-64 overflow-auto space-y-0.5">
            {rest.map(([k, v]) => (
              <div key={k} className="flex gap-2 min-w-0">
                <dt className="text-xs text-zinc-400 w-16 shrink-0 truncate">{showHidden(k)}</dt>
                <dd className="text-xs font-mono text-zinc-200 whitespace-pre-wrap break-all min-w-0">
                  <Visible text={v} />
                </dd>
              </div>
            ))}
          </dl>
        )}
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          aria-expanded={showAll}
          className={`mt-1.5 text-xs text-zinc-400 hover:text-zinc-200 rounded-sm ${focus}`}
        >
          {showAll ? "▾ Hide arguments" : "› Show all arguments"}
        </button>
        {showAll && (
          <pre className="mt-1 max-h-64 overflow-auto text-xs font-mono text-zinc-300 whitespace-pre-wrap break-all">
            <Visible text={JSON.stringify(input, null, 2) ?? ""} />
          </pre>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 px-3 py-2 border-t border-[var(--glass-border)]">
        <button type="button" disabled={answered} onClick={() => answer(false)} className={`h-8 px-3 text-xs rounded-[var(--glass-radius-sm)] glass-button ${focus}`}>
          Deny
        </button>
        {/* App tools (app_<id>_<tool>) and desktop tools ask on every call: the chat's allow list does nothing for them. */}
        {!sendsOut?.sendsOut && !toolName.startsWith("app_") && !toolName.startsWith("desktop_") && !askedByUntrustedGate(toolName, input) && (!approvalId.startsWith("cli-") || CHAT_ALLOWABLE_TOOLS.has(toolName)) && (
          <button
            type="button"
            disabled={answered}
            onClick={() => answer(true, true)}
            title={`Don't ask again for ${toolName} in this chat`}
            className={`h-8 px-3 text-xs rounded-[var(--glass-radius-sm)] glass-button ${focus}`}
          >
            Allow for this chat
          </button>
        )}
        <button type="button" disabled={answered} onClick={() => answer(true)} className={`h-8 px-3 text-xs rounded-[var(--glass-radius-sm)] glass-button-primary text-[var(--foreground)] ${focus}`}>
          Allow
        </button>
      </div>
    </motion.div>
  );
}
