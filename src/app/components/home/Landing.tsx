import Link from "next/link";
import HomeClient from "@/app/components/home/HomeClient";
import SignInLink from "@/app/components/marketing/SignInLink";
import { FEATURES_HUB, MARKETING_PAGES, pagePath } from "@/lib/marketing/pages";
import { SITE_DESCRIPTION, SITE_NAME, siteUrl } from "@/lib/site";

/** The landing shows the top of the ranking (MARKETING_PAGES order); the rest are on /features. */
const LANDING_CARDS = 6;

const cta =
  "focus-ring glass-button-primary inline-flex items-center justify-center rounded-[var(--glass-radius-md)] px-6 py-3 text-sm font-medium text-white transition";

export default function Landing() {
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: SITE_NAME,
    description: SITE_DESCRIPTION,
    ...(siteUrl() && { url: siteUrl()!.href }),
    applicationCategory: "DeveloperApplication",
    operatingSystem: "Web",
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  };

  // The same page a signed-in user sees (hero, animation, feature tour); the sections below are added after it.
  // Shortcuts and the message box lead to pages that need an account, so the middleware sends them to sign-in.
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
      />
      <HomeClient signedOut>
        <SignInLink className="focus-ring glass absolute right-4 top-4 z-10 rounded-full px-4 py-1.5 text-sm text-[var(--foreground)]/80 transition hover:bg-[var(--glass-bg-hover)] hover:text-[var(--foreground)]">
          Sign in
        </SignInLink>
        <section aria-labelledby="learn-more" className="mx-auto w-full max-w-5xl px-4 pb-20">
          <h2 id="learn-more" className="text-center text-2xl font-bold tracking-tight md:text-3xl">
            Learn what {SITE_NAME} can do
          </h2>
          <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {MARKETING_PAGES.slice(0, LANDING_CARDS).map((p) => (
              <li key={p.slug}>
                <Link
                  href={pagePath(p)}
                  className="focus-ring glass-card block h-full rounded-[var(--glass-radius-xl)] p-5 transition hover:bg-[var(--glass-bg-hover)]"
                >
                  <span className="font-semibold">{p.h1}</span>
                  <span className="mt-2 block text-sm text-[var(--foreground)]/70">{p.blurb}</span>
                </Link>
              </li>
            ))}
          </ul>
          <p className="mt-6 text-center">
            <Link href={FEATURES_HUB.path} className="focus-ring rounded underline underline-offset-4 hover:text-[var(--foreground)]">
              All features
            </Link>
          </p>
        </section>

        <section className="mx-auto w-full max-w-3xl px-4 pb-24 text-center">
          <h2 className="text-2xl font-bold tracking-tight md:text-3xl">Ready to try it?</h2>
          <p className="mt-3 text-[var(--foreground)]/70">Sign in with your Google account and start your first chat.</p>
          <div className="mt-6">
            <SignInLink className={cta}>Sign in to {SITE_NAME}</SignInLink>
          </div>
        </section>
      </HomeClient>
    </>
  );
}
