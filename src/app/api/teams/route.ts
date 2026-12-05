import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { withUser } from "@/lib/workflows/http";
import { readTeamConfig, parseTeamConfig, teamName } from "@/lib/teams/config";
import { sweepTeamOrphans } from "@/lib/teams/runner";
import { TEAM_TEMPLATES } from "@/lib/teams/templates";

const MAX_TEAMS = 20;
const RECENT_RUNS = 5;

/** The user's teams with their latest runs, and the templates the editor starts from. */
export async function GET() {
  return withUser(async (userId) => {
    await sweepTeamOrphans(userId);
    const teams = await prisma.team.findMany({ where: { userId }, orderBy: { updatedAt: "desc" } });
    const runs = await prisma.teamRun.findMany({ where: { userId, teamId: { in: teams.map((t) => t.id) } }, orderBy: { startedAt: "desc" } });
    return NextResponse.json({
      teams: teams.map((t) => ({
        id: t.id,
        name: t.name,
        config: readTeamConfig(t.config),
        updatedAt: t.updatedAt,
        runs: runs
          .filter((r) => r.teamId === t.id)
          .slice(0, RECENT_RUNS)
          .map((r) => ({ id: r.id, state: r.state, error: r.error, startedAt: r.startedAt, endedAt: r.endedAt, inputTokens: r.inputTokens, outputTokens: r.outputTokens })),
      })),
      templates: TEAM_TEMPLATES,
    });
  });
}

/** `{ name, config }`: the config is checked in full (models, tools, limits) and saved with its defaults filled in. */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { name?: unknown; config?: unknown } | null;
  return withUser(async (userId) => {
    const name = teamName(body?.name);
    if (!name) return NextResponse.json({ error: "Name the team (1 to 80 characters)" }, { status: 400 });
    const parsed = parseTeamConfig(body?.config);
    if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
    if ((await prisma.team.count({ where: { userId } })) >= MAX_TEAMS) return NextResponse.json({ error: `You can keep up to ${MAX_TEAMS} teams. Delete one first.` }, { status: 409 });
    const team = await prisma.team.create({ data: { userId, name, config: JSON.stringify(parsed.config) } });
    return NextResponse.json({ id: team.id, name: team.name, config: parsed.config }, { status: 201 });
  });
}
