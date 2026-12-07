"use client";

import { useCallback, useEffect, useState } from "react";
import { bridgeFetch, useBridge } from "@/app/hooks/useBridge";

const btn = "focus-ring glass-button h-9 rounded-[var(--glass-radius-md)] px-4 text-sm font-medium disabled:opacity-50";

interface Link {
  id: string;
  name: string;
  lastSeenAt: string | null;
}

const seen = (at: string | null) => {
  if (!at) return "not seen yet";
  const s = Math.max(0, Math.round((Date.now() - new Date(at).getTime()) / 1000));
  return s < 90 ? "seen just now" : s < 3600 ? `seen ${Math.round(s / 60)} min ago` : `seen ${new Date(at).toLocaleString()}`;
};

/** Settings > Local bridge > Link for agent desktops (docs/design/agent-teams-phase2.md, section 1): one click makes a link token on the server and hands it straight to the bridge. */
export default function BridgeDesktopLink({ compact = false }: { compact?: boolean } = {}) {
  const bridge = useBridge();
  const [links, setLinks] = useState<Link[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const [poke, setPoke] = useState(0);
  const load = useCallback(() => setPoke((n) => n + 1), []);
  useEffect(() => {
    let stop = false;
    fetch("/api/bridge/links")
      .then((res) => (res.ok ? res.json() : { links: [] }))
      .catch(() => ({ links: [] }))
      .then((body) => !stop && setLinks(body.links as Link[]));
    return () => {
      stop = true;
    };
  }, [poke]);

  async function link() {
    setBusy(true);
    setMessage("");
    const res = await fetch("/api/bridge/links", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => null);
    const made = res?.ok ? ((await res.json()) as { id: string; token: string }) : null;
    if (!made) {
      setMessage((await res?.json().catch(() => null))?.error ?? "Couldn't make a link. Try again.");
      setBusy(false);
      return;
    }
    // The bridge takes it only from this page's origin, and only when it is paired and allows this server.
    const sent = await bridgeFetch("/link", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ server: location.origin, token: made.token }) }).catch(() => null);
    if (sent?.ok) setMessage("Linked. Now run: npm run bridge -- --desktops on");
    else {
      await fetch(`/api/bridge/links?id=${made.id}`, { method: "DELETE" }).catch(() => null);
      setMessage("The bridge did not accept the link. Pair it above first, and check that it is running.");
    }
    setBusy(false);
    load();
  }

  async function revoke(id: string) {
    await fetch(`/api/bridge/links?id=${id}`, { method: "DELETE" }).catch(() => null);
    load();
  }

  return (
    <div className={compact ? "space-y-3" : "space-y-3 border-t border-[var(--glass-border)] pt-4"} data-testid="desktop-link">
      {!compact && (
        <>
          <h3 className="text-sm font-semibold">Agent desktops</h3>
          <p className="text-sm text-zinc-400">
            Team roles that need a browser can work in a desktop on your computer. Linking lets the bridge pick up their jobs from this server; desktops stay off until you run{" "}
            <code className="font-mono text-zinc-200">npm run bridge -- --desktops on</code> in a terminal (Docker needed).
          </p>
        </>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => void link()} disabled={busy || !bridge.hasToken} className={`${btn} glass-button-primary text-white`}>
          Link for agent desktops
        </button>
        {message && (
          <span className="text-sm text-zinc-300" role="status" data-testid="desktop-link-status">
            {message}
          </span>
        )}
      </div>
      {links && links.length > 0 && (
        <ul className="space-y-2" aria-label="Linked bridges">
          {links.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 text-sm text-zinc-300">
              <span>
                Linked: {l.name}, {seen(l.lastSeenAt)}
              </span>
              <button type="button" onClick={() => void revoke(l.id)} className={btn}>
                Revoke
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
