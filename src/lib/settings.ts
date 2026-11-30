import { createCipheriv, createDecipheriv, createHash, randomBytes } from "crypto";
import { prisma } from "./db";
import { PROVIDERS } from "./providers";

// Every AppSetting value (API keys, custom instructions, etc.) is encrypted
// at rest with AES-256-GCM. The key is derived from AUTH_SECRET (already a
// required env var for this app) so there's no new setup step. Values
// written before this was added have no ENC_PREFIX and are returned as-is —
// they get encrypted the next time they're saved.
const ENC_PREFIX = "enc:v1:";

function getEncryptionKey(): Buffer {
  const secret = process.env.AUTH_SECRET;
  if (!secret) {
    throw new Error("AUTH_SECRET must be set to store or read app settings");
  }
  return createHash("sha256").update(`devchat:appsetting:${secret}`).digest();
}

export function encryptValue(value: string): string {
  const key = getEncryptionKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return ENC_PREFIX + Buffer.concat([iv, authTag, ciphertext]).toString("base64");
}

/** A stored value that no longer decrypts (AUTH_SECRET changed since it was saved). Message is safe to show the user. */
export class SettingsDecryptError extends Error {
  readonly status = 409;
  constructor(settingKey?: string, message?: string, cause?: unknown) {
    const what = PROVIDERS.find((p) => p.settingKey === settingKey)?.label;
    super(
      message ??
        (what
        ? `Your saved API key for ${what} can't be read. Open Settings and enter it again.`
        : "A saved setting can't be read. Open Settings and enter it again."),
      { cause },
    );
  }
}

export function decryptValue(stored: string, settingKey?: string): string {
  if (!stored.startsWith(ENC_PREFIX)) return stored;
  const key = getEncryptionKey();
  const raw = Buffer.from(stored.slice(ENC_PREFIX.length), "base64");
  const iv = raw.subarray(0, 12);
  const authTag = raw.subarray(12, 28);
  const ciphertext = raw.subarray(28);
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch (e) {
    throw new SettingsDecryptError(settingKey, undefined, e); // the crypto error stays server-side, in `cause`
  }
}

export async function getSettingsKey(userId: string, key: string): Promise<string | null> {
  const row = await prisma.appSetting.findUnique({ where: { userId_key: { userId, key } } });
  if (!row?.value) return null;
  try {
    return decryptValue(row.value, key);
  } catch (e) {
    if (e instanceof SettingsDecryptError) return null; // unreadable counts as not saved; saving again overwrites it
    throw e;
  }
}

export async function setSettingsKey(userId: string, key: string, value: string): Promise<void> {
  const encrypted = encryptValue(value);
  await prisma.appSetting.upsert({
    where: { userId_key: { userId, key } },
    update: { value: encrypted },
    create: { userId, key, value: encrypted },
  });
}

/** Updates a setting that already exists; never creates one. False when there is none (so a racing delete wins). */
export async function updateSettingsKey(userId: string, key: string, value: string): Promise<boolean> {
  const r = await prisma.appSetting.updateMany({ where: { userId, key }, data: { value: encryptValue(value) } });
  return r.count > 0;
}

export async function deleteSettingsKey(userId: string, key: string): Promise<void> {
  await prisma.appSetting.deleteMany({ where: { userId, key } });
}

export function maskKey(key: string): string {
  if (key.length <= 8) return "•".repeat(key.length);
  return key.slice(0, 3) + "•".repeat(key.length - 6) + key.slice(-3);
}

/** Batch read of several settings in one query. Missing keys are absent, and so are rows that no longer
 *  decrypt (their names are pushed onto `unreadable` when given). */
export async function getSettingsKeys(
  userId: string,
  keys: string[],
  unreadable?: string[],
): Promise<Record<string, string>> {
  const rows = await prisma.appSetting.findMany({
    where: { userId, key: { in: keys } },
    select: { key: true, value: true },
  });
  const out: Record<string, string> = {};
  for (const row of rows) {
    if (!row.value) continue;
    try {
      out[row.key] = decryptValue(row.value, row.key);
    } catch (e) {
      if (!(e instanceof SettingsDecryptError)) throw e;
      unreadable?.push(row.key);
    }
  }
  return out;
}
