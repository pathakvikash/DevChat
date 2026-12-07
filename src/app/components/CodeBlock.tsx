"use client";

import { Copy, Check } from "lucide-react";
import CodeRunner from "./CodeRunner";
import { CopiedStatus, useCopied } from "@/app/hooks/useCopied";

interface CodeBlockProps {
  language: string;
  code: string;
}

export default function CodeBlock({ language, code }: CodeBlockProps) {
  const { copied, copy } = useCopied();

  return (
    <div className="glass-card rounded-[var(--glass-radius-md)] my-2 overflow-hidden group">
      <div className="flex select-none items-center justify-between glass-surface px-4 py-2 text-xs text-zinc-400">
        <span>{language || "code"}</span>
        <div className="flex gap-2">
          <button
            onClick={() => void copy(code)}
            className="flex items-center gap-1 hover:text-zinc-200 transition"
            title="Copy code"
          >
            {copied ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
            {copied ? "Copied!" : "Copy"}
            <CopiedStatus copied={copied} />
          </button>
        </div>
      </div>

      <CodeRunner code={code} language={language} />
    </div>
  );
}
