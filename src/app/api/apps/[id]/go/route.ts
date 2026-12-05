import { NextRequest, NextResponse } from "next/server";
import { getApp, getAppSecret } from "@/lib/apps/registry";
import { signHandoffToken, signJwksHandoffToken } from "@/lib/apps/token";
import { buildGoUrl, GoError } from "@/lib/apps/go";
import { withUser } from "@/lib/apps/http";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return withUser(async ({ userId, email }) => {
    const app = await getApp(userId, id);
    if (!app) return NextResponse.json({ error: "Not found" }, { status: 404 });
    // A link app without sign-in is just its URL.
    if (app.kind === "link" && !app.ssoPath) return NextResponse.redirect(app.baseUrl, 302);
    const q = req.nextUrl.searchParams;
    try {
      const url = await buildGoUrl(app, q.get("link"), q.get("params"), async () => {
        // JWKS (ES256) unless the app verifies with a shared secret. An app whose tools are public (auth "none")
        // still verifies its sign-in link against Orrery's public key, never a secret it was never given.
        if (app.auth !== "orrery-jwt") return signJwksHandoffToken({ appId: app.id, email });
        const secret = await getAppSecret(app.id);
        if (!secret) throw new GoError("App has no secret");
        return signHandoffToken({ appId: app.id, email, secret });
      });
      return NextResponse.redirect(url, 302);
    } catch (e) {
      if (e instanceof GoError) return NextResponse.json({ error: e.message }, { status: 400 });
      throw e;
    }
  });
}
