// Owner-only: prints how many users signed up from each public page. Needs the app's AUTH_SECRET and DATABASE_URL.
// Run: npx tsx scripts/signup-sources.ts
import { PrismaClient } from "@prisma/client";
import { decryptValue } from "../src/lib/settings";

async function main() {
  const prisma = new PrismaClient();
  const counts = new Map<string, number>();
  for (const r of await prisma.appSetting.findMany({ where: { key: "signupSource" } })) {
    const page = decryptValue(r.value, "signupSource");
    counts.set(page, (counts.get(page) ?? 0) + 1);
  }
  for (const [page, n] of [...counts].sort((a, b) => b[1] - a[1])) console.log(`${n}\t${page}`);
  await prisma.$disconnect();
}
main();
