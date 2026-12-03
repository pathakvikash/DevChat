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

async function newEncryptedKey(): Promise<string> {
  const { privateKey } = await generateKeyPair("ES256", { extractable: true });
  const privateJwk = await exportJWK(privateKey);
  return encryptValue(JSON.stringify({ kid: randomUUID(), privateKey: privateJwk }));
}

async function load(): Promise<OrrerySigningKey> {
  const row = await db.appSetting.findUnique({ where: { id: KEY_ID } });
  if (row) {
    try {
      return await parseStored(row.value);
    } catch {
      // The stored key no longer decrypts (AUTH_SECRET was rotated): replace it. Apps re-fetch the JWKS on the
      // new kid, so connections recover by themselves. ponytail: two cold starts racing here can each write a key;
      // the re-read keeps most instances on the last write, a loser recovers on its next restart.
      await db.appSetting.update({ where: { id: KEY_ID }, data: { value: await newEncryptedKey() } });
      const current = await db.appSetting.findUnique({ where: { id: KEY_ID } });
      return parseStored(current!.value);
    }
  }

  const encrypted = await newEncryptedKey();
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
