import Image from "next/image";
import Link from "next/link";
import OrreryMark from "@/app/components/OrreryMark";
import SignInLink from "@/app/components/marketing/SignInLink";
import { FEATURES_HUB, MARKETING_PAGES, pagePath, type MarketingPage as Page } from "@/lib/marketing/pages";
import { SITE_NAME, siteUrl } from "@/lib/site";

const cta =
  "focus-ring glass-button-primary inline-flex items-center justify-center rounded-[var(--glass-radius-md)] px-6 py-3 text-sm font-medium text-white transition";
const link = "focus-ring rounded underline underline-offset-4 hover:text-[var(--foreground)]";

/** Header and footer for the marketing pages (same look as the landing header). */
function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-4 py-4">
        <Link href="/" className="focus-ring flex items-center gap-2 rounded text-sm font-semibold">
          <OrreryMark decorative />
          {SITE_NAME}
        </Link>
        <div className="flex items-center gap-3">
          <Link href={FEATURES_HUB.path} className="focus-ring rounded px-2 py-1 text-sm text-[var(--foreground)]/70 hover:text-[var(--foreground)]">
            Features
          </Link>
          <SignInLink className="focus-ring glass rounded-full px-4 py-1.5 text-sm text-[var(--foreground)]/80 transition hover:bg-[var(--glass-bg-hover)] hover:text-[var(--foreground)]">
            Sign in
          </SignInLink>
        </div>
      </header>
      {children}
      <footer className="mx-auto w-full max-w-5xl px-4 pb-10 pt-6 text-sm text-[var(--foreground)]/60">
        <nav aria-label="Orrery pages">
          <ul className="flex flex-wrap gap-x-5 gap-y-2">
            <li>
              <Link href="/" className={link}>
                {SITE_NAME} home
              </Link>
            </li>
            <li>
              <Link href={FEATURES_HUB.path} className={link}>
                {FEATURES_HUB.label}
              </Link>
            </li>
            {MARKETING_PAGES.map((p) => (
              <li key={p.slug}>
                <Link href={pagePath(p)} className={link}>
                  {p.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </footer>
    </div>
  );
}

/** Escaped so a "</script>" inside the copy cannot end the tag. */
const ld = (data: unknown) => JSON.stringify(data).replace(/</g, "\\u003c");

export default function MarketingPageView({ page }: { page: Page }) {
  const base = siteUrl();
  const abs = (p: string) => (base ? new URL(p, base).href : p);
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: SITE_NAME, item: abs("/") },
          { "@type": "ListItem", position: 2, name: page.label, item: abs(pagePath(page)) },
        ],
      },
      {
        "@type": "FAQPage",
        mainEntity: page.faq.map((f) => ({
          "@type": "Question",
          name: f.q,
          acceptedAnswer: { "@type": "Answer", text: f.a },
        })),
      },
    ],
  };
  const related = page.related.map((path) => MARKETING_PAGES.find((p) => pagePath(p) === path)).filter((p): p is Page => !!p);

  return (
    <Shell>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: ld(jsonLd) }} />
      <main className="mx-auto w-full max-w-3xl px-4 pb-20">
        <nav aria-label="Breadcrumb" className="pt-6 text-sm text-[var(--foreground)]/60">
          <ol className="flex flex-wrap items-center gap-2">
            <li>
              <Link href="/" className={link}>
                {SITE_NAME}
              </Link>
            </li>
            <li aria-hidden="true">/</li>
            <li aria-current="page">{page.label}</li>
          </ol>
        </nav>

        <h1 className="mt-6 text-3xl font-bold tracking-tight md:text-5xl">{page.h1}</h1>
        <p className="mt-5 text-base text-[var(--foreground)]/70 md:text-lg">{page.intro}</p>
        <div className="mt-8">
          <SignInLink className={cta}>Sign in to {SITE_NAME}</SignInLink>
        </div>

        {/* Already a sized WebP, so it is served as is (unoptimized): no /_next/image round trip for a signed-out visitor. Lazy by default. */}
        <Image
          src={page.screenshot.src}
          alt={page.screenshot.alt}
          width={page.screenshot.width}
          height={page.screenshot.height}
          unoptimized
          // A portrait capture (the browser side panel) keeps its natural CSS width instead of being stretched.
          className={`mt-10 h-auto w-full rounded-[var(--glass-radius-xl)] border border-[var(--foreground)]/10 ${
            page.screenshot.height > page.screenshot.width ? "mx-auto max-w-[400px]" : ""
          }`}
        />


        <div className="mt-12 space-y-4">
          {page.sections.map((s) => (
            <section key={s.h2} className="glass-card rounded-[var(--glass-radius-xl)] p-6">
              <h2 className="text-xl font-semibold">{s.h2}</h2>
              <p className="mt-2 text-[var(--foreground)]/70">{s.p}</p>
              <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-[var(--foreground)]/80">
                {s.bullets.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
              {s.link && (
                <p className="mt-3 text-sm">
                  <a href={s.link.href} target="_blank" rel="noopener" className={link}>
                    {s.link.text}
                  </a>
                </p>
              )}
            </section>
          ))}
        </div>

        <section className="mt-12" aria-labelledby="faq">
          <h2 id="faq" className="text-2xl font-bold tracking-tight">
            Frequently asked questions
          </h2>
          <dl className="mt-4 space-y-5">
            {page.faq.map((f) => (
              <div key={f.q}>
                <dt className="font-semibold">{f.q}</dt>
                <dd className="mt-1 text-[var(--foreground)]/70">{f.a}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="mt-12" aria-labelledby="related">
          <h2 id="related" className="text-2xl font-bold tracking-tight">
            Related
          </h2>
          <ul className="mt-3 space-y-2">
            {related.map((r) => (
              <li key={r.slug}>
                <Link href={pagePath(r)} className={link}>
                  {r.h1}
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <section className="mt-14 text-center">
          <h2 className="text-2xl font-bold tracking-tight">Try it in {SITE_NAME}</h2>
          <div className="mt-5">
            <SignInLink className={cta}>Sign in to {SITE_NAME}</SignInLink>
          </div>
        </section>
      </main>
    </Shell>
  );
}

/** The /features hub: every page in rank order, features first, then use cases. */
export function FeaturesHubView() {
  const base = siteUrl();
  const abs = (p: string) => (base ? new URL(p, base).href : p);
  const features = MARKETING_PAGES.filter((p) => p.section === "features");
  const useCases = MARKETING_PAGES.filter((p) => p.section === "use-cases");
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: SITE_NAME, item: abs("/") },
          { "@type": "ListItem", position: 2, name: FEATURES_HUB.label, item: abs(FEATURES_HUB.path) },
        ],
      },
      {
        "@type": "ItemList",
        itemListElement: MARKETING_PAGES.map((p, i) => ({ "@type": "ListItem", position: i + 1, name: p.h1, url: abs(pagePath(p)) })),
      },
    ],
  };
  const block = (id: string, heading: string, pages: Page[]) => (
    <section className="mt-12" aria-labelledby={id}>
      <h2 id={id} className="text-2xl font-bold tracking-tight">
        {heading}
      </h2>
      <ul className="mt-4 grid gap-4 sm:grid-cols-2">
        {pages.map((p) => (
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
  );

  return (
    <Shell>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: ld(jsonLd) }} />
      <main className="mx-auto w-full max-w-3xl px-4 pb-20">
        <nav aria-label="Breadcrumb" className="pt-6 text-sm text-[var(--foreground)]/60">
          <ol className="flex flex-wrap items-center gap-2">
            <li>
              <Link href="/" className={link}>
                {SITE_NAME}
              </Link>
            </li>
            <li aria-hidden="true">/</li>
            <li aria-current="page">{FEATURES_HUB.label}</li>
          </ol>
        </nav>
        <h1 className="mt-6 text-3xl font-bold tracking-tight md:text-5xl">{FEATURES_HUB.h1}</h1>
        <p className="mt-5 text-base text-[var(--foreground)]/70 md:text-lg">{FEATURES_HUB.intro}</p>
        <div className="mt-8">
          <SignInLink className={cta}>Sign in to {SITE_NAME}</SignInLink>
        </div>
        {block("features", "Features", features)}
        {block("use-cases", "Use cases", useCases)}
      </main>
    </Shell>
  );
}
