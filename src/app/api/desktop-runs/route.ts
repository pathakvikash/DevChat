import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { withUser } from "@/lib/workflows/http";
import { readTeamConfig } from "@/lib/teams/config";
import { sweepTeamOrphans } from "@/lib/teams/runner";

const MAX_RUNS = 20;

/** The user's newest team runs that have a desktop role, for the Computer use page. */
export async function GET() {
  return withUser(async (userId) => {
    await sweepTeamOrphans(userId);
    const rows = await prisma.teamRun.findMany({ where: { userId }, orderBy: { startedAt: "desc" }, take: 100, select: { id: true, state: true, config: true, startedAt: true } });
    const runs = rows.flatMap((r) => {
      const config = readTeamConfig(r.config);
      return config?.workers.some((w) => w.desktop) ? [{ id: r.id, state: r.state, goal: config.goal, startedAt: r.startedAt }] : [];
    });
    return NextResponse.json({ runs: runs.slice(0, MAX_RUNS) });
  });
}
