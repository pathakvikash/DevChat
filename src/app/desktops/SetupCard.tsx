"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { Check, CheckCircle2, Circle, Copy } from "lucide-react";
import BridgeDesktopLink from "@/app/components/BridgeDesktopLink";
import { bridgeFetch, readBridgeToken } from "@/app/hooks/useBridge";
import { DESKTOPS_COMMAND, desktopsHealth, setupSteps, type DesktopsHealth } from "@/lib/teams/desktopSetup";

const btn = "focus-ring glass-button inline-flex h-8 items-center gap-1.5 rounded-[var(--glass-radius-md)] px-3 text-sm font-medium disabled:opacity-50";

async function readHealth(): Promise<DesktopsHealth> {
  if (!readBridgeToken()) return "unpaired";
  try {
    const res = await bridgeFetch("/health", { signal: AbortSignal.timeout(4000) });
    return desktopsHealth(await res.json().catch(() => null));
  } catch {
    return "unreachable";
  }
}

/** The live setup state: the bridge's /health plus the user's links, checked again every few seconds. */
export function useDesktopSetup() {
  const [state, setState] = useState<{ health: DesktopsHealth | null; links: { lastSeenAt: string | null }[] }>({ health: null, links: [] });
  const steps = setupSteps(state.health ?? "unreachable", state.links);
  const done = steps.done;
  useEffect(() => {
    let stop = false;
    async function check() {
      const [health, links] = await Promise.all([
        readHealth(),
        fetch("/api/bridge/links").then((r) => (r.ok ? r.json() : { links: [] })).catch(() => ({ links: [] })),
      ]);
      if (!stop) setState({ health, links: links.links });
    }
    void check();
    const t = setInterval(check, done ? 15_000 : 3_000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [done]);
  return { ...steps, health: state.health, checked: state.health !== null };
}

function Step({ n, done, title, children }: { n: number; done: boolean; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-3" data-testid="setup-step" data-done={done}>
      {done ? <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-emerald-400" aria-label="Done" /> : <Circle size={20} className="mt-0.5 shrink-0 text-zinc-500" aria-label="Not done yet" />}
      <div className="min-w-0 flex-1 space-y-2">
        <p className="text-sm font-medium text-zinc-200">
          {n}. {title}
        </p>
        {children}
      </div>
    </li>
  );
}

function CopyCommand() {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <code className="glass-input rounded-[var(--glass-radius-md)] px-3 py-1.5 font-mono text-xs text-zinc-200 select-all">{DESKTOPS_COMMAND}</code>
      <button
        type="button"
        className={btn}
        onClick={() => {
          void navigator.clipboard?.writeText(DESKTOPS_COMMAND).then(() => setCopied(true), () => {});
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />} {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

const BRIDGE_NOTE: Record<DesktopsHealth, string> = {
  unreachable: "Can't reach the bridge on this computer. Run the command in a terminal.",
  unpaired: "The bridge isn't paired with this browser. Run the command, then paste its token in Settings > Local bridge.",
  off: "The bridge is running with desktops off. Run the command to turn them on.",
  "no-docker": "Bridge running with desktops on.",
  ready: "Bridge running with desktops on.",
};

export default function SetupCard({ setup }: { setup: ReturnType<typeof useDesktopSetup> }) {
  if (setup.done) {
    return (
      <p className="glass-card mb-8 flex items-center gap-2 rounded-[var(--glass-radius-lg)] p-4 text-sm text-zinc-300" data-testid="setup-ready">
        <CheckCircle2 size={18} className="text-emerald-400" aria-hidden="true" /> Ready: the bridge, Docker and the link are all set.
      </p>
    );
  }
  return (
    <section aria-labelledby="setup-h" className="glass-card mb-8 rounded-[var(--glass-radius-lg)] p-4" data-testid="setup-card">
      <h2 id="setup-h" className="mb-3 text-sm font-semibold text-zinc-300">
        Set up your computer
      </h2>
      <ol className="space-y-4">
        <Step n={1} done={setup.bridge} title="Start the bridge with desktops on">
          {!setup.bridge && <CopyCommand />}
          <p className="text-xs text-zinc-400">
            {setup.checked ? BRIDGE_NOTE[setup.health!] : "Checking the bridge…"}{" "}
            {!setup.bridge && setup.health === "unpaired" && (
              <Link href="/settings/ai" className="focus-ring rounded-sm underline">
                Open settings
              </Link>
            )}
          </p>
        </Step>
        <Step n={2} done={setup.docker} title="Docker is running">
          <p className="text-xs text-zinc-400">{setup.docker ? "Docker answered." : setup.health === "no-docker" ? "Docker isn't running. Start Docker Desktop and wait a few seconds." : "Checked once step 1 is done."}</p>
        </Step>
        <Step n={3} done={setup.linked} title="Link this browser">
          {setup.linked ? <p className="text-xs text-zinc-400">Linked.</p> : <BridgeDesktopLink compact />}
        </Step>
      </ol>
    </section>
  );
}
