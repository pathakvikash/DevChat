# Orrery app kit

## Install

```bash
npm i orrery-app-kit
```

ESM only, Node 20+, zero runtime dependencies (Node `crypto` and Web `Request`/`Response` only: Next route handlers, Vercel functions, Express 4+). Subpaths:

| Import | Gives you |
| --- | --- |
| `orrery-app-kit` | everything except the React strip (`defineManifest`, `verifyOrreryToken`, builders, `createMcpHandler`, `ssoHandler`, `CONTRACT_VERSION`) |
| `orrery-app-kit/react` | `SuiteStrip` (needs `react >=18`, optional peer dependency) |
| `orrery-app-kit/suite-strip.js` | the same strip as plain JS |

Versioning: the package major equals the contract version (`CONTRACT_VERSION`, manifestVersion 1 today). Additive changes are minor, fixes are patch.

Fallback: no npm access? Copy `src/` (and `suite-strip.js` if you want the strip) into your app instead. The recipes below use that copy layout (`@/orrery/...`); with the package, import from `orrery-app-kit`.

| File | Purpose |
| --- | --- |
| `src/manifest.ts` | `defineManifest()` validates what you serve at `/.well-known/orrery-app.json` |
| `src/token.ts` | `verifyOrreryToken()`, `verifyHandoffToken()`, `createJtiStore()`, `OrreryAuthError` |
| `src/results.ts` | `table() timeseries() ohlc() model3d() job() link() suggestions()` and `toolResult()` |
| `src/mcp.ts` | `createMcpHandler()`, `nextRouteHandler()`, `expressMiddleware()` |
| `src/sso.ts` | `ssoHandler()` for the `/sso` landing route |
| `src/SuiteStrip.tsx`, `suite-strip.js` | "Part of Orrery" strip (React / plain JS) |

The contract is `docs/design/apps-integration.md`. Env vars: `ORRERY_APP_SECRET` (optional; when set, enables HS256), `ORRERY_APP_ID` (your manifest `id`), `ORRERY_ISSUER` (HS256 default `orrery`), `ORRERY_URL` (JWKS issuer base, default `https://dev-chat-beta.vercel.app`) and optional `ORRERY_JWKS_URL`. Set `ORRERY_URL` when Orrery uses a custom domain. With no secret, the kit verifies ES256 tokens against Orrery's public JWKS.

The Node kit supports both HS256 and JWKS modes. The FastAPI example below shows the existing HS256 recipe.

## Next.js (App Router), about 20 minutes

```ts
// app/.well-known/orrery-app.json/route.ts
import { defineManifest, orreryAuthMode } from "@/orrery/manifest";
export const GET = () => Response.json(defineManifest({
  manifestVersion: 1, id: "statmesh", name: "StatMesh",
  baseUrl: "https://statmesh-ten.vercel.app", description: "...", goodFor: "Run statistics on a dataset.",
  mcp: { url: "https://statmesh-ten.vercel.app/api/mcp" }, auth: orreryAuthMode(),
  sso: { path: "/sso" }, capabilities: ["table"], deepLinks: { home: "/" }, permission: "read",
}));

// app/api/mcp/route.ts
import { createMcpHandler, nextRouteHandler } from "@/orrery/mcp";
import { table, toolResult } from "@/orrery/results";
export const { POST, GET } = nextRouteHandler(createMcpHandler({
  name: "statmesh", version: "1.0.0",
  tools: [{
    name: "summary", description: "Summary stats", readOnly: true,
    inputSchema: { type: "object", properties: { dataset: { type: "string" } }, required: ["dataset"] },
    handler: async (args, { email }) => toolResult(table(["metric", "value"], [["mean", 3.2]]), `Summary for ${email}`),
  }],
}));

// app/sso/route.ts
import { ssoHandler } from "@/orrery/sso";
export const GET = ssoHandler({
  secret: process.env.ORRERY_APP_SECRET, appId: process.env.ORRERY_APP_ID!,
  mintSession: (email) => `session=${signMySession(email)}; Path=/; HttpOnly; Secure; SameSite=Lax`,
});
```

## Express

```ts
import express from "express";
import { createMcpHandler, expressMiddleware } from "./orrery/mcp";
const app = express();
app.get("/.well-known/orrery-app.json", (_q, r) => r.json(manifest)); // manifest from defineManifest()
app.all("/api/mcp", expressMiddleware(createMcpHandler({ name: "x", version: "1", tools })));
```

## Python (FastAPI), stdlib only

```python
import base64, hashlib, hmac, json, os, time
from fastapi import FastAPI, Header, HTTPException, Request

app = FastAPI()
SECRET, APP_ID = os.environ["ORRERY_APP_SECRET"], os.environ["ORRERY_APP_ID"]
ISSUER = os.environ.get("ORRERY_ISSUER", "orrery")
seg = lambda s: base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))

def verify(authorization: str | None, skew=30):
    if not authorization or not authorization.startswith("Bearer "): raise HTTPException(401)
    h, b, s = (authorization[7:].split(".") + ["", "", ""])[:3]
    try:
        if json.loads(seg(h)).get("alg") != "HS256": raise ValueError
        good = hmac.new(SECRET.encode(), f"{h}.{b}".encode(), hashlib.sha256).digest()
        if not hmac.compare_digest(good, seg(s)): raise ValueError
        c, now = json.loads(seg(b)), time.time()
        aud = c["aud"] if isinstance(c["aud"], list) else [c["aud"]]
        if c["iss"] != ISSUER or APP_ID not in aud or c["exp"] + skew < now or c["iat"] - skew > now: raise ValueError
        return c["sub"]
    except Exception:
        raise HTTPException(401)

@app.get("/.well-known/orrery-app.json")
def manifest():
    return {"manifestVersion": 1, "id": APP_ID, "name": "My App", "baseUrl": "https://myapp.vercel.app",
            "description": "...", "goodFor": "...", "mcp": {"url": "https://myapp.vercel.app/api/mcp"},
            "auth": "orrery-jwt", "capabilities": ["table"], "deepLinks": {}, "permission": "read"}

@app.post("/api/mcp")
async def mcp(req: Request, authorization: str | None = Header(None)):
    email, m = verify(authorization), await req.json()
    if "id" not in m: return Response(status_code=202)
    ok = lambda r: {"jsonrpc": "2.0", "id": m["id"], "result": r}
    if m["method"] == "initialize":
        return ok({"protocolVersion": "2025-03-26", "capabilities": {"tools": {}}, "serverInfo": {"name": "myapp", "version": "1"}})
    if m["method"] == "tools/list":
        return ok({"tools": [{"name": "hello", "description": "Say hi", "inputSchema": {"type": "object"}, "annotations": {"readOnlyHint": True}}]})
    if m["method"] == "tools/call":
        res = {"orrery": 1, "type": "table", "columns": ["user"], "rows": [[email]]}
        return ok({"content": [{"type": "text", "text": "1 row"}], "structuredContent": res})
    return {"jsonrpc": "2.0", "id": m["id"], "error": {"code": -32601, "message": "Method not found"}}
```

(Add `from fastapi import Response`.) For SSO, verify the `?token=` the same way, also require `purpose == "sso"` (and reject any service token that carries a `purpose` claim), reject a reused `jti`, set your own session cookie, and redirect to `next` only if it starts with a single `/`.

## Register in Orrery

For HS256 (`auth: "orrery-jwt"`), sign in as the owner, open Settings > Apps, paste your base URL, review the preview, approve, and paste the one-time secret into `ORRERY_APP_SECRET`. For secretless ES256 (`auth: "orrery-jwks"`), no secret is shown or copied; Orrery signs requests and your kit verifies them from its JWKS. Set `ORRERY_APP_ID` to your manifest `id`; optionally set `ORRERY_URL` for a non-default Orrery origin. Use `addToOrreryUrl("https://your-app.example")` to create a one-click registration link. Changing origin, permission or tool set later needs re-approval.

## Security notes

- Identity is the token `sub` (user email); count usage and apply limits per user, never from tool arguments.
- Only mark tools `readOnly: true` if they truly are. With `permission: "read"` every tool must be read-only; `"actions"` apps are asked about per call for every non-read-only tool.
- Orrery treats all app results as untrusted data, never HTML, never instructions; do the same with anything coming from Orrery. Links come only from your manifest `deepLinks`.
- Keep the secret server-side only. Handoff tokens live 60 s and are single use; `createJtiStore` is in-memory per instance (serverless instances do not share it), so use a shared store if replay matters.
- Result caps: 1000 table rows, 5000 points per series, 5000 candles. Orrery stores large results as an artifact; the model sees a summary only.

## Versioning

The kit follows `manifestVersion` (currently 1). A new major in the contract means a new kit; Orrery refuses registration for an unknown major. Re-copy the kit when the contract changes.
