"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import ClarificationForm from "./ClarificationForm";
import type { QuestionSpec } from "@/lib/chat/questionSpec";

/** A question the model wrote as JSON text instead of calling askClarification. Same card; the answer goes out as a
 *  normal message. `onAnswer` is missing on older messages and while a reply streams: then it only shows the question. */
export default function TextQuestion({ spec, onAnswer }: { spec: QuestionSpec; onAnswer?: (text: string) => boolean }) {
  const [answer, setAnswer] = useState<string | null>(null);

  if (answer !== null) {
    return (
      <div className="my-2 glass-card rounded-[var(--glass-radius-md)] border border-emerald-900/50 px-4 py-3">
        <div className="flex items-center gap-2">
          <Check size={16} className="shrink-0 text-emerald-400" aria-hidden="true" />
          <div>
            <p className="text-xs text-emerald-400/70">{spec.question}</p>
            <p className="text-sm font-medium text-emerald-200">{answer}</p>
          </div>
        </div>
      </div>
    );
  }
  if (!onAnswer) {
    return (
      <div data-testid="text-question" className="my-2 glass-card rounded-[var(--glass-radius-md)] px-4 py-3">
        <p className="text-sm text-zinc-200">{spec.question}</p>
        {spec.options && <p className="mt-1 text-xs text-zinc-400">{spec.options.join(" · ")}</p>}
      </div>
    );
  }
  return (
    <div data-testid="text-question">
      <ClarificationForm
        question={spec.question}
        type={spec.type}
        options={spec.options}
        recommended={spec.recommended}
        onAnswer={(a) => {
          if (onAnswer(a)) setAnswer(a);
        }}
      />
    </div>
  );
}
