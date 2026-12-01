import type { Metadata } from "next";
import { FeaturesHubView } from "@/app/components/marketing/MarketingPage";
import { FEATURES_HUB } from "@/lib/marketing/pages";
import { SITE_NAME, siteUrl } from "@/lib/site";

const { title, description, path } = FEATURES_HUB;

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  // No canonical when the site's address is unknown: a relative one would resolve against another host.
  alternates: siteUrl() ? { canonical: path } : undefined,
  // The share image comes from opengraph-image.tsx and twitter-image.tsx next to this file.
  openGraph: { type: "website", siteName: SITE_NAME, ...(siteUrl() && { url: path }), title, description },
  twitter: { card: "summary_large_image", title, description },
};

export default function FeaturesPage() {
  return <FeaturesHubView />;
}
