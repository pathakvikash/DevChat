import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { answerTeamApproval, parseParts, toolIdOf } from "./approvals";
import { readTeamConfig } from "./config";
import { desktopId } from "./desktopJobs";
import { parseAgents } from "./runner";

// The user drove an agent's desktop and gave it back (docs/design/agent-teams-phase2.md, section 4). The agent is told to look
// again, and an open desktop_ask_user card is approved: its Approve means "done, handed back".

export const HANDED_BACK_MESSAGE = "The desktop was handed back; take a fresh snapshot";

/** Queues the message for the role and approves its open desktop_ask_user call. True only when that moved a waiting run back to running, so a loop must be started; a running run's own loop sees the answer. */
export async function handBackDesktop(userId: string, runId: string, role: string): Promise<boolean> {
  const run = await prisma.teamRun.findFirst({ where: { id: runId, userId }, select: { agents: true, state: true } });
  const conversationId = run ? parseAgents(run.agents)[role]?.conversationId : undefined;
  if (!run || !conversationId) return false;
  const seq = (await prisma.queuedMessage.count({ where: { conversationId } })) + 1;
  await prisma.queuedMessage.create({ data: { id: randomUUID(), conversationId, text: HANDED_BACK_MESSAGE, seq } });

  const last = await prisma.message.findFirst({ where: { conversationId, role: "assistant" }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { parts: true } });
  const card = parseParts(last?.parts).find((p) => p.state === "approval-requested" && toolIdOf(p) === "desktop_ask_user");
  if (!card?.approval?.id) return false;
  const answered = (await answerTeamApproval(userId, runId, { conversationId, approvalId: card.approval.id, approved: true })).ok;
  return answered && run.state === "waiting";
}

/** Which of the user's runs and roles a desktop id belongs to (the id is a hash, so it is matched against the live desktop roles). */
export async function roleOfDesktop(userId: string, id: string): Promise<{ runId: string; role: string } | null> {
  const runs = await prisma.teamRun.findMany({ where: { userId, state: { in: ["running", "queued", "waiting", "paused"] } }, select: { id: true, config: true } });
  for (const r of runs) for (const w of readTeamConfig(r.config)?.workers ?? []) if (w.desktop && desktopId(r.id, w.name) === id) return { runId: r.id, role: w.name };
  return null;
}
