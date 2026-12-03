import { getSigningKey } from "@/lib/apps/signingKey";

export async function GET() {
  const { publicJwk } = await getSigningKey();
  const key = { ...publicJwk };
  delete key.d;
  return Response.json(
    { keys: [{ ...key, alg: "ES256", use: "sig" }] },
    { headers: { "Cache-Control": "public, max-age=300" } },
  );
}
