"use client";

import { useEffect, useState } from "react";
import { ExternalLink, Hand, MousePointer2 } from "lucide-react";
import { BRIDGE_ORIGIN } from "@/lib/bridge/constants";
import { bridgeFetch } from "@/app/hooks/useBridge";

// The live view of one agent's desktop (docs/design/agent-teams-phase2.md, section 4). The page asks the local bridge for a
// one-time ticket and shows the bridge's noVNC page in an iframe; the VNC password stays in the URL fragment, so no server sees it.

const btn = "focus-ring glass-button inline-flex h-8 items-center gap-1.5 rounded-[var(--glass-radius-md)] px-3 text-sm font-medium disabled:opacity-50";
const PING_MS = 20_000;
const NOT_REACHED = "Couldn't reach the bridge. Start it with: npm run bridge -- --desktops on (and pair it in Settings > Local bridge).";

/** The iframe address. `view_only=0` lets the user click and type in it. */
export function viewUrl(v: { path: string; websocketPath: string; password: string }, drive: boolean): string {
  return `${BRIDGE_ORIGIN}${v.path}#password=${encodeURIComponent(v.password)}&path=${encodeURIComponent(v.websocketPath)}${drive ? "" : "&view_only=1"}&autoconnect=1`;
}

async function bridgePost(path: string): Promise<Response> {
  // The bridge refuses a POST that is not application/json (its guard runs before the body is read).
  return bridgeFetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}", signal: AbortSignal.timeout(8000) });
}

/** Asks the bridge for a view ticket (each is good for one connection). */
async function fetchView(desktopId: string): Promise<{ path: string; websocketPath: string; password: string }> {
  const res = await bridgePost(`/desktops/${desktopId}/view`);
  const body = await res.json().catch(() => null);
  if (!res.ok || typeof body?.path !== "string" || typeof body?.websocketPath !== "string") throw new Error(typeof body?.error === "string" ? body.error : "The bridge has no desktop for this agent yet. It starts when the agent first needs it.");
  return { path: body.path, websocketPath: body.websocketPath, password: typeof body.password === "string" ? body.password : "" };
}

const friendly = (e: unknown) => (e instanceof Error && e.name !== "TypeError" && e.name !== "TimeoutError" ? e.message : NOT_REACHED);

/**
 * While the user drives a desktop, a ping every 20 s keeps the take-over; 60 s without one and the bridge hands the desktop back.
 * It lives at page level, so it keeps going when the Desktop tab or another agent is open instead.
 */
export function useTakeoverPing(driven: Record<string, boolean>, live: boolean) {
  const key = Object.keys(driven).filter((id) => driven[id]).sort().join(",");
  useEffect(() => {
    if (!live || !key) return;
    const ids = key.split(",");
    const t = setInterval(() => ids.forEach((id) => void bridgePost(`/desktops/${id}/takeover`).catch(() => {})), PING_MS);
    return () => clearInterval(t);
  }, [key, live]);
}

/** Shows the desktop of `role`. `live` is false once the run is over, when its desktop is gone. `drive` (kept by the page) says the user is driving it. */
export default function DesktopPane({ desktopId, role, live, drive, onDrive }: { desktopId: string; role: string; live: boolean; drive: boolean; onDrive: (drive: boolean) => void }) {
  // `n` makes a fresh view (and a fresh ticket) after Take over and Hand back.
  const [n, setN] = useState(0);
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!live) return;
    let stop = false;
    fetchView(desktopId)
      .then((b) => {
        if (stop) return;
        setError("");
        setSrc(viewUrl(b, drive));
      })
      .catch((e) => {
        if (stop) return;
        setSrc(null);
        setError(friendly(e));
      });
    return () => {
      stop = true;
    };
  }, [desktopId, live, drive, n]);

  // The iframe's ticket is used up by its own connection, so a new tab gets its own.
  async function openInTab() {
    try {
      window.open(viewUrl(await fetchView(desktopId), drive), "_blank", "noopener,noreferrer");
    } catch (e) {
      setError(friendly(e));
    }
  }

  async function change(path: "takeover" | "handback", drive: boolean) {
    setBusy(true);
    const res = await bridgePost(`/desktops/${desktopId}/${path}`).catch(() => null);
    setBusy(false);
    if (res?.ok) {
      onDrive(drive);
      setN((v) => v + 1);
    }
    else setError(res ? ((await res.json().catch(() => null))?.error ?? "The bridge refused that.") : NOT_REACHED);
  }

  if (!live) return <p className="p-4 text-sm text-zinc-400">The run is over, so {role}&apos;s desktop is closed.</p>;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 p-3" data-testid="desktop-pane" data-driving={drive}>
      <div className="flex flex-wrap items-center gap-2">
        {drive ? (
          <button type="button" onClick={() => void change("handback", false)} disabled={busy} className={btn}>
            <Hand size={14} aria-hidden="true" /> Hand back
          </button>
        ) : (
          <button type="button" onClick={() => void change("takeover", true)} disabled={busy || !src} className={btn}>
            <MousePointer2 size={14} aria-hidden="true" /> Take over
          </button>
        )}
        {src && (
          <button type="button" onClick={() => void openInTab()} className={btn}>
            <ExternalLink size={14} aria-hidden="true" /> Open in new tab
          </button>
        )}
        <span className="text-xs text-zinc-400" role="status" data-testid="desktop-mode">
          {drive ? `You are driving. ${role} waits until you hand the desktop back.` : "Watching only."}
        </span>
      </div>
      {error && (
        <p role="alert" className="rounded-[var(--glass-radius-md)] border border-amber-500/40 bg-amber-500/10 p-2 text-sm text-amber-200" data-testid="desktop-error">
          {error}
        </p>
      )}
      {src ? (
        <iframe key={src} src={src} title={`${role}'s desktop`} allow="local-network-access" className="min-h-[24rem] w-full flex-1 rounded-[var(--glass-radius-md)] border border-[var(--glass-border)] bg-black" />
      ) : (
        !error && <p className="text-sm text-zinc-400">Opening the desktop…</p>
      )}
    </div>
  );
}
