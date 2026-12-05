"use client";

import { useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowDown, ArrowUp, ChevronDown, ExternalLink, ListOrdered } from "lucide-react";
import { useApps } from "@/app/hooks/useApps";
import { usePinnedApps } from "@/app/hooks/usePinnedApps";
import { appHomeHref } from "@/lib/apps/ui";
import { movePin, resolvePins } from "@/lib/apps/pins";
import { AppIcon } from "./AppIcon";

const arrow = "flex size-6 shrink-0 items-center justify-center rounded text-zinc-400 hover:bg-[var(--row-hover)] hover:text-[var(--foreground)] disabled:opacity-30 disabled:hover:bg-transparent focus-ring";

/** The sidebar's Apps section: pinned apps in pin order, each opening in a new tab through /go. Hidden when none are pinned. */
export default function SidebarApps() {
  const { apps } = useApps();
  const { saved, save } = usePinnedApps();
  const [open, setOpen] = useState(true);
  const [reorder, setReorder] = useState(false);
  const reduceMotion = useReducedMotion();
  if (saved === undefined) return null; // wait for the pins, so the default list does not flash before the real one
  const pinnedIds = resolvePins(saved, apps);
  const pinned = pinnedIds.flatMap((id) => apps.find((a) => a.id === id) ?? []);
  if (pinned.length === 0) return null;

  return (
    <div data-testid="sidebar-apps">
      <div className="flex items-center">
        <button
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="nav-section flex min-w-0 flex-1 items-center justify-between focus-ring"
        >
          <span>Apps</span>
          <ChevronDown size={12} className={`transition-transform ${open ? "" : "-rotate-90"}`} />
        </button>
        {open && pinned.length > 1 && (
          <button onClick={() => setReorder((v) => !v)} aria-pressed={reorder} aria-label="Reorder apps" title="Reorder apps" className={`${arrow} ${reorder ? "bg-[var(--row-active)] text-[var(--foreground)]" : ""}`}>
            <ListOrdered size={12} />
          </button>
        )}
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={reduceMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={reduceMotion ? undefined : { opacity: 0 }}
            transition={{ duration: 0.15 }}
          >
            {pinned.map((app, i) => (
              <div key={app.id} className="flex items-center">
                <a
                  href={appHomeHref(app.id)}
                  target="_blank"
                  rel="noopener"
                  className="nav-row focus-ring min-w-0 flex-1"
                  title={app.status === "unreachable" ? `${app.name} (unreachable)` : app.goodFor || app.name}
                >
                  <AppIcon app={app} size={18} />
                  <span className="min-w-0 flex-1 truncate">{app.name}</span>
                  {app.status === "unreachable" && (
                    <span role="img" aria-label="Unreachable" className="size-1.5 shrink-0 rounded-full bg-red-400" />
                  )}
                  <ExternalLink size={12} className="shrink-0 text-zinc-500" aria-hidden="true" />
                </a>
                {reorder && (
                  <>
                    <button className={arrow} disabled={i === 0} aria-label={`Move ${app.name} up`} onClick={() => void save(movePin(pinnedIds, app.id, -1))}>
                      <ArrowUp size={12} />
                    </button>
                    <button className={arrow} disabled={i === pinned.length - 1} aria-label={`Move ${app.name} down`} onClick={() => void save(movePin(pinnedIds, app.id, 1))}>
                      <ArrowDown size={12} />
                    </button>
                  </>
                )}
              </div>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
