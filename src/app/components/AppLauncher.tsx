"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Pin, PinOff, Plus, Search } from "lucide-react";
import { useApps } from "@/app/hooks/useApps";
import { usePinnedApps } from "@/app/hooks/usePinnedApps";
import { useSidebar } from "@/app/contexts/SidebarContext";
import { appHomeHref } from "@/lib/apps/ui";
import { appStatus, resolvePins, togglePin, type AppStatus } from "@/lib/apps/pins";
import { AppIcon } from "./AppIcon";
import { CHAT_SPACE, NAV_SPACES } from "./spaces";

const COLUMNS = 3;
const SPACES = [CHAT_SPACE, ...NAV_SPACES];
const ring = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--glass-accent-strong)]";
const tile = `relative flex h-20 w-full flex-col items-center justify-center gap-1.5 rounded-lg px-1 text-xs text-[var(--foreground)] hover:bg-[var(--row-hover)] ${ring}`;
const STATUS: Record<AppStatus, { label: string; dot: string }> = {
  ok: { label: "Online", dot: "bg-emerald-400" },
  offline: { label: "Offline", dot: "bg-red-400" },
  setup: { label: "Needs setup", dot: "bg-amber-400" },
};

/** Whether the signed-in user may add apps. The plain list is a bare array, so this asks the owner view once. */
function useIsOwner(enabled: boolean) {
  const [owner, setOwner] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    fetch("/api/apps?all=1")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => alive && setOwner(d?.owner === true))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [enabled]);
  return owner;
}

/** The 3x3 dots button in the sidebar header and the popover it opens: Orrery's spaces, then every approved app. */
export default function AppLauncher() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const { apps } = useApps();
  const { saved, save } = usePinnedApps();
  const { close: closeSidebar } = useSidebar();
  const owner = useIsOwner(open);

  const pinned = new Set(resolvePins(saved ?? null, apps));
  const needle = q.trim().toLowerCase();
  const spaces = SPACES.filter((s) => s.label.toLowerCase().includes(needle));
  const shown = apps.filter((a) => a.name.toLowerCase().includes(needle));

  function toggle() {
    if (!open && btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - 360)), top: r.bottom + 8 });
    }
    setQ("");
    setOpen((v) => !v);
  }
  function dismiss(refocus: boolean) {
    setOpen(false);
    if (refocus) btnRef.current?.focus();
  }
  function leave() {
    setOpen(false);
    closeSidebar();
  }

  useEffect(() => {
    if (!open) return;
    searchRef.current?.focus();
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!popRef.current?.contains(t) && !btnRef.current?.contains(t)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      return dismiss(true);
    }
    const items = [...(popRef.current?.querySelectorAll<HTMLElement>("[data-launcher-item]") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (at < 0) {
      // From the search box only Down moves on; Left and Right keep editing the text.
      if (document.activeElement === searchRef.current && e.key === "ArrowDown" && items.length) {
        e.preventDefault();
        items[0].focus();
      }
      return;
    }
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -COLUMNS, ArrowDown: COLUMNS }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = at + step;
    if (next < 0) searchRef.current?.focus();
    else items[Math.min(next, items.length - 1)].focus();
  }

  return (
    <>
      <button
        ref={btnRef}
        onClick={toggle}
        aria-label="Open app launcher"
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Apps and spaces"
        className={`flex size-8 items-center justify-center rounded-lg text-zinc-400 hover:bg-[var(--row-hover)] hover:text-[var(--foreground)] ${ring}`}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          {[2.5, 8, 13.5].flatMap((cx) => [2.5, 8, 13.5].map((cy) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="1.4" />))}
        </svg>
      </button>
      {open &&
        createPortal(
          <div
            ref={popRef}
            role="dialog"
            aria-labelledby={titleId}
            onKeyDown={onKeyDown}
            style={{ "--lx": `${pos.left}px`, "--ty": `${pos.top}px` } as React.CSSProperties}
            className="fixed z-50 flex max-h-[80vh] w-full flex-col overflow-hidden border border-[var(--glass-border)] bg-[var(--background)] shadow-2xl max-md:inset-x-0 max-md:bottom-0 max-md:rounded-t-2xl md:left-[var(--lx)] md:top-[var(--ty)] md:w-[22rem] md:rounded-xl"
          >
            <h2 id={titleId} className="sr-only">App launcher</h2>
            <div className="flex items-center gap-2 border-b border-[var(--glass-border)] px-3 py-2">
              <Search size={14} className="shrink-0 text-zinc-500" aria-hidden="true" />
              <input
                ref={searchRef}
                type="search"
                aria-label="Search apps"
                placeholder="Search apps and spaces"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-zinc-500"
              />
            </div>
            <div className="overflow-y-auto p-2">
              {spaces.length > 0 && (
                <>
                  <p className="px-1 pb-1 text-[11px] text-zinc-500">Spaces</p>
                  <div className="grid grid-cols-3 gap-1">
                    {spaces.map(({ href, label, Icon }) => (
                      <Link key={href} href={href} onClick={leave} data-launcher-item className={tile}>
                        <Icon size={22} aria-hidden="true" />
                        <span className="max-w-full truncate">{label}</span>
                      </Link>
                    ))}
                  </div>
                </>
              )}
              {(shown.length > 0 || (owner && !needle)) && (
                <>
                  <p className="px-1 pb-1 pt-3 text-[11px] text-zinc-500">Apps</p>
                  <div className="grid grid-cols-3 gap-1">
                    {shown.map((app) => {
                      const isPinned = pinned.has(app.id);
                      const link = app.kind === "link";
                      const st = STATUS[appStatus(app)];
                      return (
                        <div key={app.id} className="relative" data-testid={`launcher-app-${app.id}`}>
                          <a href={appHomeHref(app.id)} target="_blank" rel="noopener" onClick={() => setOpen(false)} data-launcher-item className={tile} title={app.goodFor || app.name}>
                            <AppIcon app={app} size={28} />
                            <span className="max-w-full truncate">{app.name}</span>
                            {!link && (
                              <span className="absolute bottom-1.5 left-1.5 flex items-center" role="img" aria-label={st.label} title={st.label}>
                                <span className={`size-1.5 rounded-full ${st.dot}`} />
                              </span>
                            )}
                          </a>
                          <button
                            onClick={() => void save(togglePin(resolvePins(saved ?? null, apps), app.id))}
                            aria-pressed={isPinned}
                            aria-label={isPinned ? `Unpin ${app.name}` : `Pin ${app.name}`}
                            title={isPinned ? "Unpin from sidebar" : "Pin to sidebar"}
                            className={`absolute right-1 top-1 flex size-6 items-center justify-center rounded text-zinc-400 hover:bg-[var(--row-active)] hover:text-[var(--foreground)] ${ring} ${isPinned ? "text-[var(--foreground)]" : ""}`}
                          >
                            {isPinned ? <Pin size={12} className="fill-current" /> : <PinOff size={12} />}
                          </button>
                        </div>
                      );
                    })}
                    {owner && !needle && (
                      <Link href="/settings/apps" onClick={leave} data-launcher-item className={tile}>
                        <Plus size={22} aria-hidden="true" />
                        <span>Add app</span>
                      </Link>
                    )}
                  </div>
                </>
              )}
              {spaces.length === 0 && shown.length === 0 && <p className="px-1 py-6 text-center text-sm text-zinc-500">Nothing matches &ldquo;{q.trim()}&rdquo;</p>}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
