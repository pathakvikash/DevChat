import type { ReactNode } from "react";
import Link from "next/link";

export type Accent = "violet" | "blue" | "emerald" | "amber" | "rose" | "cyan";

interface Props {
  title: string;
  description: string;
  /** A lucide icon element or a BrandIcon element, already sized (about 20). */
  icon: ReactNode;
  accent: Accent;
  onClick?: () => void;
  href?: string;
  badge?: string;
  disabled?: boolean;
}

/** A colourful starter card: a link when it has href, else a button. Colours live in globals.css (.feature-card). */
export default function FeatureCard({ title, description, icon, accent, onClick, href, badge, disabled }: Props) {
  const cls = "feature-card focus-ring flex h-full w-full flex-col gap-3 rounded-2xl p-4 text-left disabled:cursor-not-allowed disabled:opacity-60";
  const body = (
    <>
      <span className="flex items-center justify-between gap-2">
        <span className="feature-card-icon flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" aria-hidden="true">
          {icon}
        </span>
        {badge && <span className="rounded-full border border-[var(--glass-border)] px-2 py-0.5 text-[10px] text-zinc-400">{badge}</span>}
      </span>
      <span className="block text-sm font-bold text-[var(--foreground)]">{title}</span>
      <span className="line-clamp-2 text-xs text-zinc-400">{description}</span>
    </>
  );
  if (href && !disabled) {
    return (
      <Link href={href} data-accent={accent} className={cls}>
        {body}
      </Link>
    );
  }
  return (
    <button type="button" data-accent={accent} disabled={disabled} onClick={onClick} className={cls}>
      {body}
    </button>
  );
}
