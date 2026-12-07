import { after, NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { withUser } from "@/lib/workflows/http";
import { advanceTeamRun, claimQueuedRun, deleteTeamRuns, parseAgents, sweepTeamOrphans } from "@/lib/teams/runner";
import { readTeamConfig } from "@/lib/teams/config";
import { desktopId } from "@/lib/teams/desktopJobs";

// A run picked up here keeps going in after(), so this is its time limit on a serverless host.
export const maxDuration = 300;

type Ctx = { params: Promise<{ id: string }> };

/**
 * The run's state, budget, agents and board id (poll this). A run that yielded on Vercel is `queued`: the first poll
 * that finds it claims it with a conditional update and carries it on in after().
 */
export async function GET(_req: NextRequest, { params }: Ctx) {
  const { id } = await params;
  return withUser(async (userId) => {
    await sweepTeamOrphans(userId);
    let run = await prisma.teamRun.findFirst({ where: { id, userId } });
    if (!run) return NextResponse.json({ error: "Run not found" }, { status: 404 });
    if (run.state === "queued" && (await claimQueuedRun(userId, id))) {
      after(() => advanceTeamRun(id));
      run = (await prisma.teamRun.findFirst({ where: { id, userId } })) ?? run;
    }
    const config = readTeamConfig(run.config);
    return NextResponse.json({
      id: run.id,
      teamId: run.teamId,
      state: run.state,
      error: run.error,
      summary: run.summary,
      startedAt: run.startedAt,
      endedAt: run.endedAt,
      inputTokens: run.inputTokens,
      outputTokens: run.outputTokens,
      activeMs: run.activeMs,
      budget: config?.budget ?? null,
      maxParallel: config?.maxParallel ?? null,
      goal: config?.goal ?? null,
      tableId: run.tableId,
      leadConversationId: run.leadConversationId,
      agents: parseAgents(run.agents),
      // Desktop roles and their desktop ids, for the Desktop tab.
      desktops: Object.fromEntries((config?.workers ?? []).filter((w) => w.desktop).map((w) => [w.name, desktopId(run.id, w.name)])),
    });
  });
}

/** Deletes a finished run with its chats and board. A run in progress is refused. */
export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const { id } = await params;
  return withUser(async (userId) => {
    await sweepTeamOrphans(userId);
    const run = await prisma.teamRun.findFirst({ where: { id, userId }, select: { id: true, state: true, leadConversationId: true, tableId: true } });
    if (!run) return NextResponse.json({ error: "Run not found" }, { status: 404 });
    if (["running", "queued", "waiting"].includes(run.state)) return NextResponse.json({ error: "Cancel the run before deleting it." }, { status: 409 });
    await deleteTeamRuns(userId, [run]);
    return NextResponse.json({ ok: true });
  });
}
