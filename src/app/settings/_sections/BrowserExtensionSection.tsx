"use client";

import { BrandIcon } from "@/app/components/BrandIcon";
import { useState } from "react";
import { Check, Copy, Download } from "lucide-react";
import { useToast } from "@/app/components/Toast";
import { useBrowserBridge } from "@/lib/browserBridge";
import { isExtensionOutdated } from "@/lib/browserExtension";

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
  return <section className="glass-card rounded-[var(--glass-radius-xl)] p-6 sm:p-8">
    <h2 className="text-xl font-bold">What it does</h2>
    <p className="mt-2 text-sm text-zinc-400">Open Orrery beside any tab to chat with page context, selected text, and screenshots.</p>
    <ul className="my-5 list-disc space-y-2 pl-5 text-sm text-zinc-300">
      <li>Ask questions about the page you&apos;re viewing.</li>
      <li>Send selected text to Orrery with a right-click action.</li>
      <li>Share page screenshots as context for your chat.</li>
    </ul>
    {version && <p data-testid="extension-version" className="mb-4 text-sm text-zinc-300">Installed: v{version} — {isExtensionOutdated(version) ? "update available" : "up to date"}</p>}
    <a href="/orrery-extension.zip" download className="focus-ring inline-flex items-center gap-2 rounded-[var(--glass-radius-md)] px-4 py-2 glass-button-primary text-white">
      <Download size={16} aria-hidden />Download extension
    </a>
    <h3 className="mt-7 text-base font-semibold">Install</h3>
    <ol className="mt-3 list-decimal space-y-3 pl-5 text-sm text-zinc-300">
      <li className="flex flex-wrap items-center gap-2">Open <BrandIcon brand="googlechrome" size={14} /><code className="font-mono">chrome://extensions</code><button type="button" onClick={() => void copyExtensionsAddress()} className="focus-ring inline-flex items-center gap-1 rounded-[var(--glass-radius-md)] px-2 py-1 glass-button text-xs">{copied ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}{copied ? "Copied" : "Copy"}</button></li>
      <li>Turn on Developer mode.</li>
      <li>Unzip the downloaded file, then click <strong>Load unpacked</strong> and select the <code className="font-mono">extension</code> folder.</li>
    </ol>
    <p className="mt-5 text-sm text-zinc-400">To update, download it again and unzip it over the same folder Chrome loaded (or remove Orrery and use <strong>Load unpacked</strong> on the new folder), then press <strong>Reload</strong> on the extensions page.</p>
    <p className="mt-2 text-sm text-zinc-400">Works in Chrome and Microsoft Edge.</p>
  </section>;
}
