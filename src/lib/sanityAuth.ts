import Credentials from "next-auth/providers/credentials";
import { prisma } from "@/lib/db";
import { setSettingsKey } from "@/lib/settings";
import { isSanityMode, SANITY_PROVIDER_ID, SANITY_USER } from "@/lib/sanityMode";

// Signs in the one fixed test user. It reads no input, so no identity can be supplied.
export function sanityAuthProviders(env: NodeJS.ProcessEnv = process.env) {
  if (!isSanityMode(env)) return [];
  return [
    Credentials({
      id: SANITY_PROVIDER_ID,
      name: "Sanity test user",
      credentials: {},
      authorize: async () => {
        if (!isSanityMode()) return null;
        const user = await prisma.user.upsert({
          where: { email: SANITY_USER.email },
          update: {},
          create: SANITY_USER,
        });
        // The test user never sees the first-run setup (/start), so specs open the app as before.
        await setSettingsKey(user.id, "onboardedAt", new Date().toISOString());
        return user;
      },
    }),
  ];
}
