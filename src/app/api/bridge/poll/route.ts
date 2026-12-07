import { after, NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { advanceTeamRun, claimQueuedRun } from "@/lib/teams/runner";
import { activeDesktops, claimJobs, linkForToken, pollBody, writeResults } from "@/lib/teams/desktopJobs";
import { handBackDesktop, roleOfDesktop } from "@/lib/teams/desktopHandBack";

// The local bridge calls this to hand in results and pull desktop jobs (docs/design/agent-teams-phase2.md, section 1).
// Auth is the link token (Authorization: Bearer), not a session: src/middleware.ts leaves this path out.
// Runs claimed here keep going in after(), so this is their time limit on a serverless host.
export const maxDuration = 300;

const LONG_POLL_MS = 20_000;
const CHECK_MS = 750;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const unauthorized = () => NextResponse.json({ error: "Unauthorized" }, { status: 401 });

export async function POST(req: NextRequest) {
  const token = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1]?.trim() ?? "";
  const link = await linkForToken(token);
  if (!link) return unauthorized();

  const parsed = pollBody.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Bad poll body" }, { status: 400 });
  const { results, desktops } = parsed.data;

  const driving = desktops.filter((d) => d.driving).map((d) => d.id);
  await prisma.bridgeLink.updateMany({ where: { id: link.id, revokedAt: null }, data: { lastSeenAt: new Date(), driving: JSON.stringify(driving) } });
  await writeResults(link, results);

  // A desktop that was driven and no longer is: the user handed it back.
  for (const id of link.driving.filter((d) => desktops.some((x) => x.id === d && !x.driving))) {
    const at = await roleOfDesktop(link.userId, id);
    if (!at) continue;
    await handBackDesktop(link.userId, at.runId, at.role).catch((e) => console.error("[teams] hand back failed:", e));
    after(() => advanceTeamRun(at.runId)); // a run that was waiting on the ask-user card is running again

  }

  // An unwatched run that yielded on Vercel is picked up here, so it keeps going while the bridge is up.
  for (const r of await prisma.teamRun.findMany({ where: { userId: link.userId, state: "queued" }, select: { id: true } })) {
    if (await claimQueuedRun(link.userId, r.id)) after(() => advanceTeamRun(r.id));
  }

  const { active, live } = await activeDesktops(link.userId);
  let jobs = await claimJobs(link);
  // Long-poll only while a desktop run is going; otherwise answer at once.
  for (const end = Date.now() + LONG_POLL_MS; live && jobs.length === 0 && Date.now() < end && !req.signal.aborted; ) {
    await sleep(CHECK_MS);
    jobs = await claimJobs(link);
  }
  return NextResponse.json({ jobs, active, longPoll: live });
}
