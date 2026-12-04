"use client";

import { BrandIcon } from "@/app/components/BrandIcon";
import { useState } from "react";
import { Check, Copy, Download } from "lucide-react";
import { useToast } from "@/app/components/Toast";
import { useBrowserBridge } from "@/lib/browserBridge";
import { isExtensionOutdated } from "@/lib/browserExtension";

function StepCard({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return <li className="glass-card flex flex-col gap-2 rounded-[var(--glass-radius-lg)] p-4 text-sm text-zinc-300">
    <span aria-hidden className="flex h-7 w-7 items-center justify-center rounded-full glass-button text-xs font-semibold">{n}</span>
    <h4 className="text-base font-semibold text-[var(--foreground)]">{title}</h4>
    {children}
  </li>;
}

export default function BrowserExtensionSection() {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);
  // Only known inside the extension frame; elsewhere version is null and nothing is shown.
  const { version } = useBrowserBridge();
  async function copyExtensionsAddress() {
    try {
      await navigator.clipboard.writeText("chrome://extensions");
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast("Couldn't copy the Chrome extensions address.", "error");
    }
  }
  return <div className="space-y-6">
    <section className="glass-card flex flex-col items-start gap-5 rounded-[var(--glass-radius-xl)] p-6 sm:flex-row sm:items-center sm:p-8">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/icon.svg" alt="" width={64} height={64} className="h-16 w-16 shrink-0 rounded-2xl" />
      <div className="min-w-0 flex-1">
        <h2 className="text-xl font-bold">Orrery in your browser&apos;s side panel</h2>
        <p className="mt-1 text-sm text-zinc-400">Chat about the page you&apos;re on, send selected text, and share screenshots, without leaving the tab.</p>
        {version && <p data-testid="extension-version" className="mt-2 text-sm text-zinc-300">Installed: v{version} — {isExtensionOutdated(version) ? "update available" : "up to date"}</p>}
      </div>
      <div className="flex flex-col items-start gap-2 sm:items-center">
        <a href="/orrery-extension.zip" download className="focus-ring inline-flex items-center gap-2 rounded-[var(--glass-radius-md)] px-6 py-3 text-base font-semibold glass-button-primary text-white">
          <Download size={18} aria-hidden />Download extension
        </a>
        <p className="text-xs text-zinc-400">Works in Chrome and Microsoft Edge.</p>
      </div>
    </section>

    <section aria-labelledby="ext-install">
      <h3 id="ext-install" className="text-base font-semibold">Install in three steps</h3>
      <ol className="mt-3 grid gap-3 sm:grid-cols-3">
        <StepCard n={1} title="Download and unzip">
          <p>Download the file above, then unzip it. You get a folder named <code className="font-mono">extension</code>.</p>
        </StepCard>
        <StepCard n={2} title="Open the extensions page">
          <p className="flex flex-wrap items-center gap-2">Open <BrandIcon brand="googlechrome" size={14} /><code className="font-mono">chrome://extensions</code><button type="button" onClick={() => void copyExtensionsAddress()} className="focus-ring inline-flex items-center gap-1 rounded-[var(--glass-radius-md)] px-2 py-1 glass-button text-xs">{copied ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}{copied ? "Copied" : "Copy"}</button></p>
          <p>Turn on Developer mode.</p>
        </StepCard>
        <StepCard n={3} title="Load the folder">
          <p>Click <strong>Load unpacked</strong> and select the <code className="font-mono">extension</code> folder, or drag the folder onto the page.</p>
        </StepCard>
      </ol>
    </section>

    <section className="glass-card rounded-[var(--glass-radius-xl)] p-6">
      <h3 className="text-base font-semibold">Updating</h3>
      <p className="mt-2 text-sm text-zinc-400">To update, download it again and unzip it over the same folder Chrome loaded (or remove Orrery and use <strong>Load unpacked</strong> on the new folder), then press <strong>Reload</strong> on the extensions page.</p>
    </section>
  </div>;
}
