"use client";

import { MessageSquareDashed, PanelRight } from "lucide-react";
import OrreryMark from "../OrreryMark";
import { useProfile } from "@/app/hooks/useSettingsApi";

interface EmptyStateProps {
  modelName: string;
  temporary?: boolean;
  /** Parent chat's title when this is a side chat. */
  sideOf?: string;
  /** Sends a starter prompt. */
  onPick?: (text: string) => void;
}

export default function EmptyState({ modelName, temporary, sideOf, onPick }: EmptyStateProps) {
  const { starters } = useProfile();
  if (sideOf !== undefined) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-zinc-400 px-6">
        <PanelRight size={32} className="mb-4 text-zinc-400" aria-hidden />
        <h2 className="text-xl font-semibold text-zinc-300 mb-2">Side chat</h2>
        <p className="text-sm text-center max-w-md">
          Ask about &ldquo;{sideOf}&rdquo;. Nothing here is added to it.
        </p>
      </div>
    );
  }

  if (temporary) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-zinc-400 px-6">
        <MessageSquareDashed size={40} className="mb-4" />
        <h2 className="text-xl font-semibold text-zinc-300 mb-2">Temporary chat</h2>
        <p className="text-sm text-center max-w-md">
          Not in your history or search, and memory is off. Deleted when you leave or after 24 hours.
        </p>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col items-center justify-center text-zinc-500 px-6">
      <OrreryMark decorative size={56}className="mb-4" />
      <h2 className="text-xl font-semibold text-zinc-300 mb-2">
        Start the conversation
      </h2>
      <p className="text-sm text-center max-w-md">
        Ask anything. Currently using{" "}
        <span className="text-zinc-300 font-medium">{modelName}</span>
        . Switch models from the dropdown in the input bar below.
      </p>
      {onPick && starters.length > 0 && (
        <div className="mt-6 flex max-w-xl flex-wrap justify-center gap-2">
          {starters.map((q) => (
            <button key={q} type="button" onClick={() => onPick(q)} className="glass-button rounded-full px-3.5 py-2 text-xs text-zinc-300">
              {q}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
