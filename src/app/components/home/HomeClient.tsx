"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { motion, useScroll, useTransform } from "framer-motion";
import {
  Sparkles,
  MessageSquare,
  HardDrive,
  Brain,
  BookOpen,
  ArrowUp,
  ChevronDown,
} from "lucide-react";
import { useFolders } from "@/app/hooks/useFolders";
import { fetchProfile, sendSignupSource, useProfile } from "@/app/hooks/useSettingsApi";
import { HomeTour } from "@/app/components/home/HomeTour";
import { ONBOARDED_KEY } from "@/lib/firstRun";
import { SmoothScroll, useScrollTo } from "@/app/components/home/SmoothScroll";

const prompts = [
  { icon: MessageSquare, label: "Start a conversation", action: "/c/new" },
  { icon: HardDrive, label: "Browse Claude system", action: "/claude" },
  { icon: Brain, label: "View user memory", action: "/memory" },
  { icon: BookOpen, label: "Open knowledge base", action: "/kb" },
];

/** Chevron at the bottom of the hero that scrolls to the feature tour. Must render inside <SmoothScroll>. */
function ScrollHint() {
  const scrollTo = useScrollTo();
  return (
    <motion.button
      type="button"
      data-home-motion
      onClick={() => scrollTo("#tour")}
      className="focus-ring mx-auto mb-6 mt-auto flex flex-col items-center gap-1 rounded-full px-3 py-2 text-xs text-[var(--foreground)]/50 transition hover:text-[var(--foreground)]"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ delay: 0.9, duration: 0.4 }}
    >
      See what Orrery can do
      <ChevronDown size={16} className="animate-[float_2.4s_ease-in-out_infinite]" />
    </motion.button>
  );
}

/**
 * The home page. `children` render below the feature tour (extra sections, e.g. the signed-out page's cards).
 * `signedOut` skips the folders request, which needs an account and would log a 401 on the public page.
 */
export default function HomeClient({ children, signedOut }: { children?: React.ReactNode; signedOut?: boolean }) {
  return signedOut ? <HomeView showClaude signedOut>{children}</HomeView> : <SignedInHome>{children}</SignedInHome>;
}

// A browser without the flag has not been checked for first run yet. The gate script in layout.tsx sets
// data-first-run-check on <html> before the first paint and globals.css hides the signed-in home (data-home-gate);
// the effect below reveals it once /api/profile answers. The hero renders the same on the server and the client,
// so returning users get it in the first paint. The signed-out landing has no data-home-gate and is never hidden.
function SignedInHome({ children }: { children?: React.ReactNode }) {
  const { hostTools, loaded, error } = useFolders();
  const router = useRouter();
  const { name, starters } = useProfile();
  useEffect(() => {
    sendSignupSource();
    const reveal = () => document.documentElement.removeAttribute("data-first-run-check");
    fetchProfile()
      .then((p) => {
        if (p.needsFirstRun) return router.replace("/start");
        try {
          localStorage.setItem(ONBOARDED_KEY, "1");
        } catch {}
        reveal();
      })
      .catch(reveal);
  }, [router]);
  // hidden only once we know it is off
  return <HomeView showClaude={!loaded || !!error || hostTools} name={name} starters={starters}>{children}</HomeView>;
}

// A question typed before signing in survives the Google round trip here (same tab) and is prefilled, never sent.
const DRAFT_KEY = "orrery:home-draft";
const DRAFT_MAX = 4000;

function HomeView({ children, showClaude, signedOut, name, starters }: { children?: React.ReactNode; showClaude: boolean; signedOut?: boolean; name?: string; starters?: string[] }) {
  const router = useRouter();
  const [input, setInput] = useState("");
  const heroRef = useRef<HTMLElement>(null);
  // Fade with the hero's own scroll progress, so tall screens fade as the hero leaves too.
  const { scrollYProgress } = useScroll({ target: heroRef, offset: ["start start", "end start"] });
  const heroOpacity = useTransform(scrollYProgress, [0, 0.6], [1, 0]);
  const heroY = useTransform(scrollYProgress, [0, 0.6], [0, -40]);
  const heroPointer = useTransform(scrollYProgress, (v) => (v > 0.5 ? "none" : "auto"));

  useEffect(() => {
    if (signedOut) return;
    try {
      const draft = sessionStorage.getItem(DRAFT_KEY);
      if (draft === null) return;
      sessionStorage.removeItem(DRAFT_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reads sessionStorage after mount (SSR-safe)
      setInput(draft);
    } catch {}
  }, [signedOut]);

  const handleSubmit = useCallback(() => {
    const q = input.trim();
    if (!q) {
      router.push("/c/new");
      return;
    }
    if (signedOut) {
      try {
        sessionStorage.setItem(DRAFT_KEY, q.slice(0, DRAFT_MAX));
      } catch {}
      router.push("/login?callbackUrl=%2F");
      return;
    }
    router.push(`/c/new?q=${encodeURIComponent(q)}`);
  }, [input, router, signedOut]);

  return (
    <SmoothScroll>
      <div data-home-gate={signedOut ? undefined : ""} className="relative overflow-x-clip bg-[var(--background)] text-[var(--foreground)]">
        <section ref={heroRef} className="relative flex min-h-[100svh] flex-col">
          {/* Center Content */}
          <motion.div
            data-home-motion
            style={{ opacity: heroOpacity, y: heroY, pointerEvents: heroPointer }}
            className="flex-1 flex flex-col items-center justify-center px-4 py-12"
          >
            {/* Hero */}
            <motion.div
              className="text-center mb-10"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, ease: "easeOut" }}
            >
              <motion.div
                className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full glass border border-[var(--glass-border)] text-xs text-[var(--foreground)]/50 mb-5"
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ delay: 0.15, duration: 0.4 }}
              >
                <Sparkles size={12} />
                AI Chat Platform
              </motion.div>

              <motion.h1
                className="text-5xl md:text-7xl font-bold tracking-tight"
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.25, duration: 0.5 }}
              >
                <span className="bg-gradient-to-r from-green-400 via-yellow-400 to-green-500 bg-clip-text text-transparent">
                  Orrery
                </span>
              </motion.h1>
              {name && <h2 className="mt-3 text-xl font-semibold text-[var(--foreground)]/70">Hi {name}</h2>}
            </motion.div>

            {/* Input */}
            <motion.div
              className="w-full max-w-xl flex items-center gap-2"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.4, duration: 0.5 }}
            >
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleSubmit()}
                aria-label="Message"
                placeholder="Ask anything..."
                className="flex-1 glass-input rounded-[var(--glass-radius-xl)] px-5 py-4 text-base outline-none"
              />
              <button
                onClick={handleSubmit}
                aria-label="Send"
                className="size-13 flex items-center justify-center rounded-[var(--glass-radius-xl)] bg-gradient-to-br from-green-500 to-yellow-500 hover:from-green-400 hover:to-yellow-400 text-white shadow-lg shadow-green-600/25 transition-all"
              >
                <ArrowUp size={20} />
              </button>
            </motion.div>

            {/* Feature Prompts */}
            <motion.div
              className="flex flex-wrap items-center justify-center gap-2 mt-6 max-w-xl"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.6, duration: 0.4 }}
            >
              {/* Starters for the use cases picked in the setup; none picked keeps the shortcuts. */}
              {starters?.map((q) => (
                <motion.button
                  key={q}
                  onClick={() => router.push(`/c/new?q=${encodeURIComponent(q)}`)}
                  className="px-3.5 py-2 rounded-full glass border border-[var(--glass-border)] text-xs text-[var(--foreground)]/60 hover:text-[var(--foreground)] hover:bg-[var(--glass-bg-hover)] transition"
                  whileHover={{ scale: 1.04 }}
                  whileTap={{ scale: 0.96 }}
                >
                  {q}
                </motion.button>
              ))}
              {!starters?.length && prompts
                .filter((p) => showClaude || p.action !== "/claude")
                .map((p) => (
                  <motion.button
                    key={p.label}
                    onClick={() => router.push(p.action)}
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-full glass border border-[var(--glass-border)] text-xs text-[var(--foreground)]/60 hover:text-[var(--foreground)] hover:bg-[var(--glass-bg-hover)] transition"
                    whileHover={{ scale: 1.04 }}
                    whileTap={{ scale: 0.96 }}
                  >
                    <p.icon size={13} />
                    {p.label}
                  </motion.button>
                ))}
            </motion.div>
            {!signedOut && (
              <Link href="/settings/extension" className="focus-ring mt-4 rounded px-2 py-1 text-xs text-[var(--foreground)]/50 underline underline-offset-4 transition hover:text-[var(--foreground)]">
                Get the browser extension
              </Link>
            )}
          </motion.div>
          <ScrollHint />
        </section>
        <HomeTour hostTools={!!showClaude} />
        {children}
      </div>
    </SmoothScroll>
  );
}
