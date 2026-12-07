import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { withUser } from "@/lib/workflows/http";
import { sha256 } from "@/lib/teams/desktopJobs";

// Links between the user's local bridge and this server (docs/design/agent-teams-phase2.md, section 1). Session auth.
const MAX_LINKS = 5;

/** The user's active links, never the token. */
export async function GET() {
  return withUser(async (userId) => {
    const links = await prisma.bridgeLink.findMany({ where: { userId, revokedAt: null }, orderBy: { createdAt: "desc" }, select: { id: true, name: true, lastSeenAt: true, createdAt: true } });
    return NextResponse.json({ links });
  });
}

/** Makes a link: a 256-bit token, returned once. Only its sha256 is stored. */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const name = typeof body?.name === "string" && body.name.trim() ? body.name.trim().slice(0, 60) : "Local bridge";
  return withUser(async (userId) => {
    // Linking again under the same name replaces the older link, so it never counts against the limit.
    await prisma.bridgeLink.updateMany({ where: { userId, name, revokedAt: null }, data: { revokedAt: new Date() } });
    if ((await prisma.bridgeLink.count({ where: { userId, revokedAt: null } })) >= MAX_LINKS) return NextResponse.json({ error: `You have ${MAX_LINKS} links. Revoke one first.` }, { status: 409 });
    const token = `orl_${randomBytes(32).toString("base64url")}`;
    const link = await prisma.bridgeLink.create({ data: { userId, name, tokenHash: sha256(token) }, select: { id: true, name: true, createdAt: true } });
    return NextResponse.json({ ...link, token }, { status: 201 });
  });
}

/** Revokes a link (`?id=`): its token stops working at once. */
export async function DELETE(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id") ?? "";
  return withUser(async (userId) => {
    const r = await prisma.bridgeLink.updateMany({ where: { id, userId, revokedAt: null }, data: { revokedAt: new Date() } });
    return r.count > 0 ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Link not found" }, { status: 404 });
  });
}
