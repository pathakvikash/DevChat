"use client";

import { Suspense, use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, ShieldQuestion, Square, RotateCcw, Users } from "lucide-react";
import type { UIMessage } from "ai";
import AppShell, { SidebarToggleButton } from "@/app/components/AppShell";
import ChatMessages from "@/app/components/ChatMessages";
import { ToolAnswersProvider, type ApprovalAnswer } from "@/app/components/ToolAnswers";
import { useToast } from "@/app/components/Toast";
import RowDrawer, { cellText, type TableRow } from "@/app/tables/components/RowDrawer";
import type { Column } from "@/lib/workflows/tables";
import { buildMessagesFromConversation } from "@/lib/utils/conversation";
import { formatTokens } from "@/app/workflows/components/RunStatus";
import DesktopPane, { useTakeoverPing } from "./DesktopPane";
import { LIVE_STATES, useTeamRun, type TeamRunState, type TeamRunView } from "../../useTeamRun";

const inputClass = "focus-ring glass-input w-full rounded-[var(--glass-radius-md)] px-3 py-2 text-sm disabled:opacity-60";
const btn = "focus-ring glass-button inline-flex h-8 items-center gap-1.5 rounded-[var(--glass-radius-md)] px-3 text-sm font-medium disabled:opacity-50";

const STATE_LABEL: Record<TeamRunState, string> = {
  running: "Running",
  queued: "Waiting for the next check",
  waiting: "Needs your OK",
  paused: "Paused",
  interrupted: "Interrupted",
  failed: "Failed",
  succeeded: "Done",
  cancelled: "Cancelled",
};
const STATE_DOT: Record<TeamRunState, string> = {
  running: "bg-blue-400 animate-pulse",
  queued: "bg-blue-400",
  waiting: "bg-amber-400",
  paused: "bg-amber-400",
  interrupted: "bg-amber-400",
  failed: "bg-red-400",
  succeeded: "bg-green-400",
  cancelled: "bg-zinc-400",
};
const AGENT_DOT: Record<string, { label: string; dot: string }> = {
  idle: { label: "Idle", dot: "bg-zinc-400" },
  ready: { label: "Ready", dot: "bg-blue-400" },
  running: { label: "Working", dot: "bg-blue-400 animate-pulse" },
  waiting: { label: "Needs your OK", dot: "bg-amber-400" },
};
const TASK_DOT: Record<string, string> = { todo: "bg-zinc-400", doing: "bg-blue-400", waiting: "bg-amber-400", done: "bg-green-400", failed: "bg-red-400" };

// The board's columns (lib/teams/tools.ts has the server copy; that file imports the database, so the page keeps its own).
const BOARD_COLUMNS: Column[] = [
  { key: "title", label: "Title", type: "text" },
  { key: "brief", label: "Brief", type: "longtext" },
  { key: "role", label: "Role", type: "text" },
  { key: "output", label: "Output", type: "longtext" },
];

const roleLabel = (role: string) => (role === "lead" ? "Lead" : role);
const minutes = (ms: number) => Math.floor(ms / 60_000);

function Dot({ cls, label }: { cls: string; label: string }) {
  // Colour marks the dot only; the word always sits beside it.
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400">
      <span className={`h-2 w-2 shrink-0 rounded-full ${cls}`} aria-hidden="true" />
      {label}
    </span>
  );
}

/** The board: the run's table, one line per task, a click opens the whole row. */
function Board({ rows, onOpen }: { rows: TableRow[] | null; onOpen: (r: TableRow) => void }) {
  if (rows === null) return <p className="text-sm text-zinc-400">Loading…</p>;
  if (rows.length === 0) return <p className="text-sm text-zinc-400">No tasks yet. The lead plans first.</p>;
  return (
    <ul className="space-y-2">
      {rows.map((r) => (
        <li key={r.id}>
          <button type="button" onClick={() => onOpen(r)} className="focus-ring glass-card w-full rounded-[var(--glass-radius-md)] p-3 text-left" data-testid="board-task">
            <span className="block truncate text-sm font-medium text-[var(--foreground)]">{cellText(r.data.title) || "Untitled task"}</span>
            <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
              <Dot cls={TASK_DOT[r.status] ?? "bg-zinc-400"} label={r.status} />
              {cellText(r.data.role) && <span className="text-xs text-zinc-400">{cellText(r.data.role)}</span>}
            </span>
            {cellText(r.data.output) && <span className="mt-1 line-clamp-2 block text-xs text-zinc-400">{cellText(r.data.output)}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** One agent's saved chat, read-only, with the approval cards live. */
function Transcript({ conversationId, version, running, answer }: { conversationId: string; version: string; running: boolean; answer: (a: ApprovalAnswer) => void }) {
  const [state, setState] = useState<{ id: string; messages: UIMessage[] } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let stop = false;
    fetch(`/api/conversations/${conversationId}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((conv) => {
        if (stop || !conv) return;
        const messages = buildMessagesFromConversation(conv).filter((m) => m.role === "user" || m.role === "assistant") as unknown as UIMessage[];
        setState({ id: conversationId, messages });
      })
      .catch(() => {});
    return () => {
      stop = true;
    };
  }, [conversationId, version]);
  const messages = state?.id === conversationId ? state.messages : null;
  if (!messages) return <p className="p-4 text-sm text-zinc-400">Loading…</p>;
  if (messages.length === 0) return <p className="p-4 text-sm text-zinc-400">Nothing yet.</p>;
  return (
    <ToolAnswersProvider value={{ answerApproval: answer, answerPlan: () => {} }}>
      <ChatMessages messages={messages} isLoading={running} scrollRef={scrollRef} onQuote={() => {}} quoteSuppressed compact toolsAvailable />
    </ToolAnswersProvider>
  );
}

function Steer({ conversationId, role, disabled }: { conversationId: string; role: string; disabled: boolean }) {
  const { toast } = useToast();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  async function send() {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    const res = await fetch(`/api/conversations/${conversationId}/queue`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: crypto.randomUUID(), text: t }),
    }).catch(() => null);
    setBusy(false);
    if (res?.ok) {
      setText("");
      toast(`Queued for ${roleLabel(role)}. It reads it on its next turn.`, "success");
    } else toast("Couldn't queue the message. Try again.", "error");
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
      className="flex items-end gap-2 border-t border-[var(--glass-border)] p-3"
    >
      <label className="min-w-0 flex-1">
        <span className="sr-only">Message to {roleLabel(role)}</span>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} disabled={disabled} placeholder={disabled ? "The run is over" : `Steer ${roleLabel(role)}…`} className={`${inputClass} resize-none`} />
      </label>
      <button type="submit" disabled={disabled || busy || !text.trim()} className={btn}>
        Send
      </button>
    </form>
  );
}

function RaiseBudget({ run, onDone }: { run: TeamRunView; onDone: () => void }) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [tokens, setTokens] = useState(String(run.budget?.maxTokens ?? 300_000));
  const [mins, setMins] = useState(String(run.budget?.maxMinutes ?? 30));
  async function go() {
    const res = await fetch(`/api/team-runs/${run.id}/resume`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ maxTokens: Number(tokens), maxMinutes: Number(mins) }) });
    if (res.status === 202) {
      setOpen(false);
      onDone();
      return;
    }
    toast((await res.json().catch(() => ({}))).error ?? "Couldn't raise the budget.", "error");
  }
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className={btn}>
        Raise budget
      </button>
    );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void go();
      }}
      className="glass-card flex flex-wrap items-end gap-2 rounded-[var(--glass-radius-md)] p-2"
    >
      <label className="text-xs text-zinc-400">
        Tokens
        <input type="number" min={run.budget?.maxTokens} value={tokens} onChange={(e) => setTokens(e.target.value)} className={`${inputClass} !w-28 !py-1`} />
      </label>
      <label className="text-xs text-zinc-400">
        Minutes
        <input type="number" min={run.budget?.maxMinutes} value={mins} onChange={(e) => setMins(e.target.value)} className={`${inputClass} !w-20 !py-1`} />
      </label>
      <button type="submit" className={btn}>
        Raise and resume
      </button>
      <button type="button" onClick={() => setOpen(false)} className={btn}>
        Close
      </button>
    </form>
  );
}

export default function TeamRunPage({ params }: { params: Promise<{ id: string }> }) {
  // useSearchParams (?tab=desktop) needs a Suspense boundary above it.
  return (
    <Suspense fallback={null}>
      <TeamRunView params={params} />
    </Suspense>
  );
}

function TeamRunView({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  // ?tab=desktop opens the first desktop role's Desktop tab (the Computer use page links here).
  const wantDesktop = useSearchParams().get("tab") === "desktop";

  const { toast } = useToast();
  const { run, loaded, restart } = useTeamRun(id);
  const [pick, setPick] = useState<string | null>(null);
  const [rows, setRows] = useState<TableRow[] | null>(null);
  const [open, setOpen] = useState<TableRow | null>(null);
  const [tab, setTab] = useState<"transcript" | "desktop">(wantDesktop ? "desktop" : "transcript");
  // Desktops the user is driving, kept here so the take-over ping goes on when their pane is not showing.
  const [driven, setDriven] = useState<Record<string, boolean>>({});
  useTakeoverPing(driven, !!run && [...LIVE_STATES, "paused"].includes(run.state));

  // Anything that can change the board or a chat changes this key, so both are fetched again then.
  const version = run ? `${run.state}|${run.inputTokens + run.outputTokens}|${Object.values(run.agents).map((a) => a.status).join(",")}` : "";
  const tableId = run?.tableId;
  useEffect(() => {
    if (!tableId) return;
    let stop = false;
    fetch(`/api/tables/${tableId}/rows`)
      .then((res) => (res.ok ? res.json() : null))
      .then((page) => !stop && page && setRows(page.rows))
      .catch(() => {});
    return () => {
      stop = true;
    };
  }, [tableId, version]);

  const agents = useMemo(() => Object.entries(run?.agents ?? {}), [run?.agents]);
  const selected = pick && run?.agents[pick] ? pick : (wantDesktop && Object.keys(run?.desktops ?? {})[0]) || "lead";
  const conversationId = run?.agents[selected]?.conversationId;
  const needsOk = agents.filter(([, a]) => a.status === "waiting");
  const desktopId = run?.desktops?.[selected];
  const showDesktop = !!desktopId && tab === "desktop";

  const answer = useCallback(
    async (a: ApprovalAnswer) => {
      if (!conversationId) return;
      const res = await fetch(`/api/team-runs/${id}/approvals`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId, approvalId: a.approvalId, approved: a.approved, allowForRun: a.approved && a.allowForChat === true }),
      }).catch(() => null);
      if (res?.status === 202) restart();
      else if (res?.status === 409) {
        toast("That was already answered.", "info");
        restart();
      } else toast((await res?.json().catch(() => ({})))?.error ?? "Couldn't send the answer. Try again.", "error");
    },
    [conversationId, id, restart, toast],
  );

  async function act(path: "cancel" | "resume") {
    const res = await fetch(`/api/team-runs/${id}/${path}`, { method: "POST" });
    if (res.ok) return restart();
    toast((await res.json().catch(() => ({}))).error ?? "That didn't work. Try again.", "error");
  }

  if (!loaded) return <AppShell><main className="p-8 text-sm text-zinc-400">Loading…</main></AppShell>;
  if (!run)
    return (
      <AppShell>
        <main className="p-8 text-sm text-zinc-400">
          Run not found. <Link href="/teams" className="focus-ring rounded-sm underline">Back to Teams</Link>
        </main>
      </AppShell>
    );

  const used = run.inputTokens + run.outputTokens;
  const canResume = ["paused", "failed", "interrupted"].includes(run.state);
  const canCancel = [...LIVE_STATES, "paused", "interrupted"].includes(run.state);
  const over = !!run.budget && (used >= run.budget.maxTokens || run.activeMs >= run.budget.maxMinutes * 60_000);

  return (
    <AppShell>
      <main className="min-h-full p-4 text-[var(--foreground)] sm:p-6">
        <div className="mx-auto max-w-7xl">
          <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
            <SidebarToggleButton />
            <Link href="/teams" aria-label="Back to Teams" className="focus-ring glass-button inline-flex h-8 w-8 items-center justify-center rounded-[var(--glass-radius-md)]">
              <ArrowLeft size={16} aria-hidden="true" />
            </Link>
            <div className="min-w-0 flex-1 basis-60">
              <h1 className="truncate text-lg font-bold sm:text-xl">{run.goal ?? "Team run"}</h1>
              <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
                <span data-testid="run-state"><Dot cls={STATE_DOT[run.state]} label={STATE_LABEL[run.state]} /></span>
                {run.budget && (
                  <span className="text-xs text-zinc-400" data-testid="run-budget">
                    {formatTokens(used)} / {formatTokens(run.budget.maxTokens)} tokens · {minutes(run.activeMs)} / {run.budget.maxMinutes} min
                  </span>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canResume && (
                <button type="button" onClick={() => void act("resume")} disabled={over} className={btn}>
                  <RotateCcw size={14} aria-hidden="true" /> Resume
                </button>
              )}
              {canResume && <RaiseBudget run={run} onDone={restart} />}
              {canCancel && (
                <button type="button" onClick={() => void act("cancel")} className={btn}>
                  <Square size={14} aria-hidden="true" /> Cancel
                </button>
              )}
            </div>
          </div>

          {run.error && run.state !== "succeeded" && (
            <p role="status" className="glass-card mb-4 rounded-[var(--glass-radius-md)] p-3 text-sm text-amber-300" data-testid="run-error">
              {run.error}
            </p>
          )}
          {run.state === "succeeded" && run.summary && (
            <section aria-labelledby="summary-h" className="glass-card mb-4 rounded-[var(--glass-radius-md)] p-4" data-testid="run-summary">
              <h2 id="summary-h" className="mb-1 text-sm font-semibold">Summary</h2>
              <p className="whitespace-pre-wrap text-sm text-zinc-300">{run.summary}</p>
            </section>
          )}
          {needsOk.length > 0 && (
            <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-[var(--glass-radius-md)] border border-amber-500/40 bg-amber-500/10 p-3" data-testid="needs-ok">
              <ShieldQuestion size={18} className="text-amber-400" aria-hidden="true" />
              <span className="text-sm font-medium">Needs your OK</span>
              {needsOk.map(([role]) => (
                <button key={role} type="button" onClick={() => { setPick(role); setTab("transcript"); }} className={btn}>
                  {roleLabel(role)}
                </button>
              ))}
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_15rem_minmax(0,1.5fr)]">
            <section aria-labelledby="board-h">
              <h2 id="board-h" className="mb-2 text-sm font-semibold text-zinc-300">Board</h2>
              <Board rows={rows} onOpen={setOpen} />
            </section>

            <section aria-labelledby="agents-h">
              <h2 id="agents-h" className="mb-2 text-sm font-semibold text-zinc-300">Agents</h2>
              <ul className="space-y-2">
                {agents.map(([role, a]) => {
                  const d = AGENT_DOT[a.status] ?? AGENT_DOT.idle;
                  return (
                    <li key={role}>
                      <button
                        type="button"
                        onClick={() => setPick(role)}
                        aria-pressed={role === selected}
                        data-testid={`agent-${role}`}
                        className={`focus-ring glass-card w-full rounded-[var(--glass-radius-md)] p-3 text-left ${role === selected ? "ring-1 ring-blue-400" : ""}`}
                      >
                        <span className="flex items-center gap-2 text-sm font-medium">
                          <Users size={14} className="shrink-0 text-zinc-400" aria-hidden="true" />
                          <span className="truncate">{roleLabel(role)}</span>
                        </span>
                        <span className="mt-1 flex items-center justify-between gap-2">
                          <Dot cls={d.dot} label={d.label} />
                          <span className="text-xs text-zinc-500">{formatTokens(a.tokens ?? 0)} tokens</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>

            <section aria-labelledby="chat-h" className="glass-card flex min-h-[24rem] flex-col rounded-[var(--glass-radius-lg)] lg:h-[calc(100vh-13rem)]">
              <h2 id="chat-h" className="border-b border-[var(--glass-border)] px-4 py-2 text-sm font-semibold text-zinc-300">
                {roleLabel(selected)}
              </h2>
              {desktopId && (
                <div role="tablist" aria-label={`${roleLabel(selected)} views`} className="flex gap-1 border-b border-[var(--glass-border)] px-3 py-1">
                  {(["transcript", "desktop"] as const).map((t) => (
                    <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`focus-ring rounded-[var(--glass-radius-md)] px-3 py-1 text-sm ${tab === t ? "glass-button" : "text-zinc-400"}`}>
                      {t === "transcript" ? "Transcript" : "Desktop"}
                    </button>
                  ))}
                </div>
              )}
              {showDesktop && <DesktopPane key={desktopId} desktopId={desktopId} role={roleLabel(selected)} live={[...LIVE_STATES, "paused"].includes(run.state)} drive={!!driven[desktopId]} onDrive={(d) => setDriven((m) => ({ ...m, [desktopId]: d }))} />}
              <div className={`min-h-0 flex-1 flex-col ${showDesktop ? "hidden" : "flex"}`}>
                {conversationId && <Transcript conversationId={conversationId} version={version} running={run.agents[selected]?.status === "running"} answer={(a) => void answer(a)} />}
              </div>
              {conversationId && !showDesktop && <Steer conversationId={conversationId} role={selected} disabled={["succeeded", "cancelled", "failed"].includes(run.state)} />}
            </section>
          </div>
        </div>
      </main>
      <RowDrawer row={open} columns={BOARD_COLUMNS} title={open ? cellText(open.data.title) : ""} onClose={() => setOpen(null)} />
    </AppShell>
  );
}
