import type { CSSProperties, ReactNode } from "react";
import { brandIcon } from "@/lib/brandIcons";

/** Brands whose own colour disappears on a dark background get a light tint in dark mode. */
export function isDarkHex(hex: string): boolean {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b < 90;
}

/** Real brand logo in its brand colour, decorative (the name is always shown beside it). Unknown brand renders `fallback` (default nothing) so callers keep their own icon. */
export function BrandIcon({ brand, size = 16, className = "", fallback = null }: { brand: string; size?: number; className?: string; fallback?: ReactNode }) {
  const icon = brandIcon(brand);
  if (!icon) return <>{fallback}</>;
  const dark = isDarkHex(icon.hex);
  const style = { width: size, height: size, "--brand": `#${icon.hex}` } as CSSProperties;
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" data-brand={icon.slug} style={style}
      className={`shrink-0 text-[var(--brand)] ${dark ? "dark:text-zinc-200" : ""} ${className}`}>
      <path fill="currentColor" d={icon.path} />
    </svg>
  );
}
