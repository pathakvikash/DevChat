# Apps without shared secrets (orrery-jwks)

Goal: connecting an app to Orrery takes at most 3 clicks and no secret copying. Additive to the
apps contract (manifestVersion stays 1); `orrery-jwt` (HS256 shared secret) keeps working unchanged.

## How it works
- Orrery holds one ES256 signing key pair and publishes the public key at `GET /.well-known/jwks.json`.
- An app whose manifest says `"auth": "orrery-jwks"` gets the same per-call bearer token as today
  (`aud` = app id, `sub` = user email, `exp` = iat+60, `jti`; handoff tokens carry `purpose`), but signed
  ES256 with header `kid`, and `iss` = Orrery's public origin (e.g. `https://dev-chat-beta.vercel.app`).
- The app verifies against Orrery's JWKS. Nothing secret is copied anywhere.
- Registration of an `orrery-jwks` app creates no secret and shows no secret card: paste URL, Check app,
  Approve and add. With `?add=<url>` on `/settings/apps` the URL is prefilled and checked automatically,
  so an "Add to Orrery" link in the app makes it one click (Approve).

## Orrery (this repo)
1. `src/lib/apps/signingKey.ts`: `getSigningKey()` returns `{ kid, privateKey, publicJwk }`. Stored in the
   global `AppSetting` row with fixed `id: "orrery-signing-key"` (userId null), value = private JWK JSON
   encrypted with the existing helpers in `src/lib/settings.ts`. Missing → generate with `jose`
   `generateKeyPair("ES256", { extractable: true })`, random `kid`, `create` with that fixed id; on unique
   conflict re-read (two cold starts racing must end with one key). Cache in module memory.
2. `src/app/.well-known/jwks.json/route.ts`: `{ keys: [publicJwk + { kid, alg: "ES256", use: "sig" }] }`,
   `Cache-Control: public, max-age=300`. Public: make sure `src/proxy.ts` does not require auth for it.
3. `src/lib/apps/token.ts`: sign ES256 with `kid` when the app's auth is `orrery-jwks`; HS256 path unchanged.
   `iss` for jwks = Orrery's public origin from the existing site-URL helper (find it; do not add a new env).
4. `src/lib/apps/types.ts` / manifest schema: auth enum gains `"orrery-jwks"`.
5. Registration (`src/lib/apps/registry.ts`): jwks apps store no secret (`secretEnc` is non-null in the
   schema: store `""`, no migration). Preview lists tools signed. Register response has no `secret`.
6. `src/app/settings/apps/page.tsx`: no secret card when there is no secret; read `?add=` → prefill and run
   Check app once.
7. Docs: `docs/design/apps-integration.md` gets an `orrery-jwks` section; kit README too.

## Kit `orrery-app-kit` 1.1.0 (kit/orrery-app-kit, zero deps)
- `verifyOrreryToken` / `verifyHandoffToken`: if `ORRERY_APP_SECRET` is set → HS256 exactly as today.
  Otherwise JWKS mode: URL from `ORRERY_JWKS_URL`, else `${ORRERY_URL}/.well-known/jwks.json`, `ORRERY_URL`
  defaulting to `https://dev-chat-beta.vercel.app`. Verify ES256 with `node:crypto`
  (`createPublicKey({ key: jwk, format: "jwk" })`, `verify("sha256", data, { key, dsaEncoding: "ieee-p1363" }, sig)`),
  check `iss` = ORRERY_URL origin, `aud`, `exp` (30 s skew), `jti` replay store as today. Cache JWKS 10 min;
  refetch once on unknown `kid`.
- `orreryAuthMode()` → `"orrery-jwt" | "orrery-jwks"`; `defineManifest` accepts `"orrery-jwks"`.
- `addToOrreryUrl(appBaseUrl, orreryUrl?)` → `${orreryUrl}/settings/apps?add=${encodeURIComponent(appBaseUrl)}`.
- Version 1.1.0 (additive minor).

## Tests (must fail without the change)
- Orrery-signed jwks token verifies with the kit against Orrery's JWKS (mock fetch); wrong aud / expired /
  unknown kid / HS256 token in jwks mode are rejected.
- jwks route returns one ES256 key with kid; no private fields (`d`) ever.
- signingKey: two concurrent first calls end with one stored key.
- Registering an `orrery-jwks` app returns no secret.

## Phase 2 (sibling apps, separate PRs)
Each app: manifest `auth` = `orreryAuthMode()`; verify via JWKS when no secret. Then remove
`ORRERY_APP_SECRET` from its hosting and re-add it in Orrery (2 clicks).
