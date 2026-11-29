import Link from "next/link";
import { ArrowUp, Brain, MessageSquare, Settings, Sparkles } from "lucide-react";
import OrreryMark from "@/app/components/OrreryMark";
import { MARKETING_PAGES, pagePath } from "@/lib/marketing/pages";
import { SITE_DESCRIPTION, SITE_NAME, siteUrl } from "@/lib/site";

// Where each chip lands after sign-in (the login page honours callbackUrl).
const CHIPS = [
  { icon: MessageSquare, label: "New chat", to: "/c/new" },
  { icon: Brain, label: "Memory", to: "/memory" },
  { icon: Settings, label: "Settings", to: "/settings" },
];
const afterLogin = (to: string) => `/login?callbackUrl=${encodeURIComponent(to)}`;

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

  return (
    <div className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
      />
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-4 py-4">
        <span className="flex items-center gap-2 text-sm font-semibold">
          <OrreryMark decorative />
          {SITE_NAME}
        </span>
        <Link
          href="/login"
          className="focus-ring glass rounded-full px-4 py-1.5 text-sm text-[var(--foreground)]/80 transition hover:bg-[var(--glass-bg-hover)] hover:text-[var(--foreground)]"
        >
          Sign in
        </Link>
      </header>

      <main>
        {/* Same hero as the signed-in home: badge, gradient name, message box, shortcuts. No client JS: the box is a
            plain form that goes to sign-in, so the page stays static. */}
        <section className="mx-auto flex min-h-[70svh] w-full max-w-3xl flex-col items-center justify-center px-4 py-16 text-center">
          <div className="animate-[md-in_0.6s_ease-out]">
            <div className="glass mb-5 inline-flex items-center gap-2 rounded-full border border-[var(--glass-border)] px-4 py-1.5 text-xs text-[var(--foreground)]/50">
              <Sparkles size={12} aria-hidden />
              AI Chat Platform
            </div>
            <p className="text-5xl font-bold tracking-tight md:text-7xl">
              <span className="bg-gradient-to-r from-green-400 via-yellow-400 to-green-500 bg-clip-text text-transparent">
                {SITE_NAME}
              </span>
            </p>
            <h1 className="mx-auto mt-4 max-w-xl text-base font-normal text-[var(--foreground)]/70 md:text-lg">
              One AI chat workspace for every model
            </h1>
          </div>

          <form action="/login" className="mt-8 flex w-full max-w-xl animate-[md-in_0.9s_ease-out] items-center gap-2">
            <input
              type="text"
              aria-label="Message"
              placeholder="Ask anything..."
              className="glass-input flex-1 rounded-[var(--glass-radius-xl)] px-5 py-4 text-base outline-none"
            />
            <button
              type="submit"
              aria-label="Send"
              className="flex size-13 items-center justify-center rounded-[var(--glass-radius-xl)] bg-gradient-to-br from-green-500 to-yellow-500 text-white shadow-lg shadow-green-600/25 transition-all hover:from-green-400 hover:to-yellow-400"
            >
              <ArrowUp size={20} aria-hidden />
            </button>
          </form>

          <div className="mt-6 flex max-w-xl animate-[md-in_1.2s_ease-out] flex-wrap items-center justify-center gap-2">
            {CHIPS.map((c) => (
              <Link
                key={c.label}
                href={afterLogin(c.to)}
                className="focus-ring glass flex items-center gap-1.5 rounded-full border border-[var(--glass-border)] px-3.5 py-2 text-xs text-[var(--foreground)]/60 transition hover:bg-[var(--glass-bg-hover)] hover:text-[var(--foreground)]"
              >
                <c.icon size={13} aria-hidden />
                {c.label}
              </Link>
            ))}
          </div>
        </section>

        <section aria-labelledby="learn-more" className="mx-auto w-full max-w-5xl px-4 pb-20">
          <h2 id="learn-more" className="text-center text-2xl font-bold tracking-tight md:text-3xl">
            Learn what {SITE_NAME} can do
          </h2>
          <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {MARKETING_PAGES.map((p) => (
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
        </section>

        <section className="mx-auto w-full max-w-3xl px-4 pb-24 text-center">
          <h2 className="text-2xl font-bold tracking-tight md:text-3xl">Ready to try it?</h2>
          <p className="mt-3 text-[var(--foreground)]/70">Sign in with your Google account and start your first chat.</p>
          <div className="mt-6">
            <Link href="/login" className={cta}>
              Sign in to {SITE_NAME}
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
