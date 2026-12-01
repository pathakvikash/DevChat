import type { MetadataRoute } from "next";
import { PUBLIC_PATHS, siteUrl } from "@/lib/site";

// PUBLIC_PATHS is "/", the /features hub, then the pages in rank order: priority falls from 0.9 (hub and top page) to 0.5.
export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteUrl();
  if (!base) return []; // no known host: list nothing rather than another host's URLs
  const ranked = PUBLIC_PATHS.length - 2; // without "/" and the hub
  return PUBLIC_PATHS.map((p, i) => ({
    url: new URL(p, base).href,
    changeFrequency: "monthly",
    priority: i === 0 ? 1 : i === 1 ? 0.9 : Math.round((0.9 - (0.4 * (i - 2)) / Math.max(ranked - 1, 1)) * 100) / 100,
  }));
}
