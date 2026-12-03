import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BrandIcon, isDarkHex } from "@/app/components/BrandIcon";
import { brandIcon, providerBrand, VISUAL_BRAND_SLUGS, BRAND_ICONS } from "@/lib/brandIcons";

describe("BrandIcon", () => {
  it("renders a known brand in its colour", () => {
    const html = renderToStaticMarkup(h(BrandIcon, { brand: "python", size: 20 }));
    expect(html).toContain("<svg");
    expect(html).toContain('data-brand="python"');
    expect(html).toContain("#3776AB");
    expect(html).not.toContain("dark:text-zinc-200");
  });

  it("accepts aliases and any case", () => {
    expect(brandIcon("Java")?.slug).toBe("openjdk");
    expect(brandIcon("  PYTHON ")?.slug).toBe("python");
  });

  it("renders nothing, or the fallback, for an unknown brand", () => {
    expect(renderToStaticMarkup(h(BrandIcon, { brand: "not-a-brand" }))).toBe("");
    expect(renderToStaticMarkup(h(BrandIcon, { brand: "", fallback: h("i", null, "x") }))).toBe("<i>x</i>");
  });

  it("gives dark brand colours a light dark-mode variant", () => {
    expect(isDarkHex("000000")).toBe(true);
    expect(isDarkHex("3776AB")).toBe(false);
    expect(renderToStaticMarkup(h(BrandIcon, { brand: "nextdotjs" }))).toContain("dark:text-zinc-200");
  });

  it("every allowed visual slug has a mark; providers map to brands", () => {
    for (const slug of VISUAL_BRAND_SLUGS) expect(BRAND_ICONS[slug], slug).toBeTruthy();
    expect(providerBrand("Google Gemini")).toBe("googlegemini");
    expect(providerBrand("NVIDIA NIM")).toBe("nvidia");
    expect(providerBrand("Claude Code")).toBe("claude");
    expect(providerBrand("Mystery")).toBe("");
  });
});
