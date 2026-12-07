import { prisma } from "@/lib/db";
import { readTeamConfig } from "./config";
import { parseAgents } from "./runner";

// Answering an approval card in a team run (docs/design/agent-teams-phase1.md, section 4). The saved tool part goes from
// approval-requested to approval-responded with one conditional update, so a stale or repeated answer matches nothing (409).

export type Part = { type?: string; toolName?: string; state?: string; approval?: { id?: string; approved?: boolean; reason?: string }; [k: string]: unknown };

export interface AnswerInput {
  conversationId: string;
  approvalId: string;
  approved: boolean;
  /** Add the tool to this role's auto-allow list for the rest of the run. */
  allowForRun?: boolean;
  /** Said to the model when `approved` is false, in place of "The user denied this call." */
  reason?: string;
}
export type AnswerResult = { ok: true; runId: string } | { ok: false; status: 400 | 404 | 409; error: string };

export const parseParts = (json: string | null | undefined): Part[] => {
  try {
    const v = JSON.parse(json || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};
export const toolIdOf = (p: Part): string => (p.type === "dynamic-tool" ? String(p.toolName ?? "") : String(p.type ?? "").replace(/^tool-/, ""));

export const OUTCOME_UNKNOWN = "Outcome unknown: this call was approved and may have run before the server stopped. Check the result before doing it again.";

/**
 * Called as a turn starts on an answered approval. An approved call is stamped `runStartedAt` just before the turn runs it;
 * if the turn is cut off (process killed) before its result is saved, the stamp is still there on the next try, and the call
 * is settled as "outcome unknown" instead of being run a second time. Denied calls never run, so they are left as they are.
 */
export function settleAnswered(parts: Part[], now = Date.now()): { parts: Part[]; changed: boolean } {
  let changed = false;
  const next = parts.map((p) => {
    if (p?.state !== "approval-responded" || p.approval?.approved !== true) return p;
    changed = true;
    return p.runStartedAt ? { ...p, state: "output-error", errorText: OUTCOME_UNKNOWN } : { ...p, runStartedAt: now };
  });
  return { parts: next, changed };
}

export async function answerTeamApproval(userId: string, runId: string, input: AnswerInput): Promise<AnswerResult> {
  const run = await prisma.teamRun.findFirst({ where: { id: runId, userId } });
  if (!run) return { ok: false, status: 404, error: "Run not found" };
  const role = Object.entries(parseAgents(run.agents)).find(([, a]) => a.conversationId === input.conversationId)?.[0];
  if (!role) return { ok: false, status: 404, error: "That agent is not in this run" };
  if (run.state !== "waiting" && run.state !== "running") return { ok: false, status: 409, error: "This run is not waiting for an answer." };

  const msg = await prisma.message.findFirst({ where: { conversationId: input.conversationId, role: "assistant" }, orderBy: { createdAt: "desc" }, select: { id: true, parts: true } });
  const parts = parseParts(msg?.parts);
  const at = parts.findIndex((p) => p?.approval?.id === input.approvalId);
  if (!msg || at < 0) return { ok: false, status: 404, error: "Approval not found" };
  const part = parts[at];
  if (part.state !== "approval-requested") return { ok: false, status: 409, error: "This approval was already answered." };

  const answered = parts.map((p, i) =>
    i === at ? { ...p, state: "approval-responded", approval: { ...p.approval, approved: input.approved, ...(input.approved ? {} : { reason: input.reason ?? "The user denied this call." }) } } : p,
  );
  // Compare and swap on the exact saved text: a second answer, or a turn that saved over it, matches nothing.
  const swapped = await prisma.message.updateMany({ where: { id: msg.id, conversationId: input.conversationId, parts: msg.parts }, data: { parts: JSON.stringify(answered) } });
  if (swapped.count === 0) return { ok: false, status: 409, error: "This approval was already answered." };

  if (input.approved && input.allowForRun && role !== "lead") {
    const config = readTeamConfig(run.config);
    const w = config?.workers.find((x) => x.name === role);
    const id = toolIdOf(part);
    // Desktop tools decide from the page each time, so they are never auto-allowed.
    if (config && w && id && !id.startsWith("mcp_") && !id.startsWith("app_") && !id.startsWith("desktop_") && !w.autoAllow.includes(id) && w.autoAllow.length < 20) {
      w.autoAllow.push(id);
      await prisma.teamRun.updateMany({ where: { id: runId, userId }, data: { config: JSON.stringify(config) } });
    }
  }
  // A waiting run goes back to running (a new attempt, so no older loop writes over it). A running run's loop sees the
  // answer at the top of its next round. ponytail: if the loop saves `waiting` in the same millisecond this misses it; a cron tick (phase 4) would catch it.
  await prisma.teamRun.updateMany({ where: { id: runId, userId, state: "waiting" }, data: { state: "running", heartbeatAt: new Date(), attempt: { increment: 1 } } });
  return { ok: true, runId };
}
