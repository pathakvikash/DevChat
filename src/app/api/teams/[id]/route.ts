import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { withUser } from "@/lib/workflows/http";
import { parseTeamConfig, readTeamConfig, teamName } from "@/lib/teams/config";
import { deleteTeamRuns, sweepTeamOrphans } from "@/lib/teams/runner";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Ctx) {
  const { id } = await params;
  return withUser(async (userId) => {
    await sweepTeamOrphans(userId);
    const team = await prisma.team.findFirst({ where: { id, userId } });
    if (!team) return NextResponse.json({ error: "Team not found" }, { status: 404 });
    const runs = await prisma.teamRun.findMany({ where: { teamId: id, userId }, orderBy: { startedAt: "desc" }, take: 20 });
    return NextResponse.json({
      id: team.id,
      name: team.name,
      config: readTeamConfig(team.config),
      updatedAt: team.updatedAt,
      runs: runs.map((r) => ({ id: r.id, state: r.state, error: r.error, summary: r.summary, startedAt: r.startedAt, endedAt: r.endedAt, inputTokens: r.inputTokens, outputTokens: r.outputTokens })),
    });
  });
}

/** `{ name?, config? }`: a run that already started keeps the settings it started with. */
export async function PUT(req: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const body = (await req.json().catch(() => null)) as { name?: unknown; config?: unknown } | null;
  return withUser(async (userId) => {
    const data: { name?: string; config?: string } = {};
    if (body?.name !== undefined) {
      const name = teamName(body.name);
      if (!name) return NextResponse.json({ error: "Name the team (1 to 80 characters)" }, { status: 400 });
      data.name = name;
    }
    let config;
    if (body?.config !== undefined) {
      const parsed = parseTeamConfig(body.config);
      if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
      config = parsed.config;
      data.config = JSON.stringify(config);
    }
    if (Object.keys(data).length === 0) return NextResponse.json({ error: "Send a name or a config" }, { status: 400 });
    const r = await prisma.team.updateMany({ where: { id, userId }, data });
    if (r.count === 0) return NextResponse.json({ error: "Team not found" }, { status: 404 });
    return NextResponse.json({ id, ...(data.name ? { name: data.name } : {}), ...(config ? { config } : {}) });
  });
}

/** Deletes the team, its runs, and each run's chats and board. A team with a run in progress is refused. */
export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const { id } = await params;
  return withUser(async (userId) => {
    await sweepTeamOrphans(userId);
    const team = await prisma.team.findFirst({ where: { id, userId }, select: { id: true } });
    if (!team) return NextResponse.json({ error: "Team not found" }, { status: 404 });
    const busy = await prisma.teamRun.findFirst({ where: { teamId: id, userId, state: { in: ["running", "queued", "waiting"] } }, select: { id: true } });
    if (busy) return NextResponse.json({ error: "This team has a run in progress. Cancel it first.", runId: busy.id }, { status: 409 });
    await deleteTeamRuns(userId, await prisma.teamRun.findMany({ where: { teamId: id, userId }, select: { id: true, leadConversationId: true, tableId: true } }));
    await prisma.team.deleteMany({ where: { id, userId } });
    return NextResponse.json({ ok: true });
  });
}
