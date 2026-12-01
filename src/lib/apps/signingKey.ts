import { randomUUID } from "node:crypto";
import { exportJWK, generateKeyPair, importJWK, type JWK, type KeyLike } from "jose";
import { prisma } from "@/lib/db";
import { decryptValue, encryptValue } from "@/lib/settings";

const KEY_ID = "orrery-signing-key";
const db = prisma as typeof prisma & { appSetting: typeof prisma.appSetting };

export interface OrrerySigningKey {
  kid: string;
  privateKey: KeyLike | Uint8Array;
  publicJwk: JWK;
}

let cached: Promise<OrrerySigningKey> | undefined;

async function load(): Promise<OrrerySigningKey> {
  const row = await db.appSetting.findUnique({ where: { id: KEY_ID } });
  if (row) return parseStored(row.value);

  const { privateKey } = await generateKeyPair("ES256", { extractable: true });
  const kid = randomUUID();
  const privateJwk = await exportJWK(privateKey);
  const stored = JSON.stringify({ kid, privateKey: privateJwk });
  const encrypted = encryptValue(stored);
  try {
    await db.appSetting.create({
      data: { id: KEY_ID, userId: null, key: KEY_ID, value: encrypted },
    });
    return parseStored(encrypted);
  } catch (error) {
    if ((error as { code?: string })?.code !== "P2002") throw error;
    const winner = await db.appSetting.findUnique({ where: { id: KEY_ID } });
    if (!winner) throw error;
    return parseStored(winner.value);
  }
}

async function parseStored(value: string): Promise<OrrerySigningKey> {
  const stored = JSON.parse(decryptValue(value)) as { kid: string; privateKey: JWK };
  const publicJwk = { ...stored.privateKey };
  delete publicJwk.d;
  publicJwk.kid = stored.kid;
  publicJwk.alg = "ES256";
  publicJwk.use = "sig";
  return { kid: stored.kid, privateKey: await importJWK(stored.privateKey, "ES256"), publicJwk };
}

export function getSigningKey(): Promise<OrrerySigningKey> {
  if (!cached) {
    cached = load().catch((error) => {
      cached = undefined;
      throw error;
    });
  }
  return cached;
}
