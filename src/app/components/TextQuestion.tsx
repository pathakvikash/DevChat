"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import ClarificationForm from "./ClarificationForm";
import CodeBlock from "./CodeBlock";
import type { QuestionSpec } from "@/lib/chat/questionSpec";

/** A question the model wrote as JSON text instead of calling askClarification. Same card; the answer goes out as a
 *  normal message. `onAnswer` is missing on older messages and while a reply streams: then it only shows the question.
 *  `json` is the original text: "Show JSON" reveals it as a code block, in case it was meant as an example. */
export default function TextQuestion({ spec, json, onAnswer }: { spec: QuestionSpec; json: string; onAnswer?: (text: string) => boolean }) {
  const [answer, setAnswer] = useState<string | null>(null);
  const [showJson, setShowJson] = useState(false);

  let card;
  if (answer !== null) {
    card = (
      <div className="my-2 glass-card rounded-[var(--glass-radius-md)] border border-[var(--ok-text)]/30 px-4 py-3">
        <div className="flex items-center gap-2">
          <Check size={16} className="shrink-0 text-[var(--ok-text)]" aria-hidden="true" />
          <div>
            <p className="text-xs text-[var(--ok-text)] opacity-70">{spec.question}</p>
            <p className="text-sm font-medium text-[var(--ok-text)]">{answer}</p>
          </div>
        </div>
      </div>
    );
  } else if (!onAnswer) {
    card = (
      <div className="my-2 glass-card rounded-[var(--glass-radius-md)] px-4 py-3">
        <p className="text-sm text-zinc-200">{spec.question}</p>
        {spec.options && <p className="mt-1 text-xs text-zinc-400">{spec.options.join(" · ")}</p>}
      </div>
    );
  } else {
    card = (
      <ClarificationForm
        question={spec.question}
        type={spec.type}
        options={spec.options}
        recommended={spec.recommended}
        onAnswer={(a) => {
          if (onAnswer(a)) setAnswer(a);
        }}
      />
    );
  }

  return (
    <div data-testid="text-question">
      {card}
      <button
        type="button"
        onClick={() => setShowJson((v) => !v)}
        aria-expanded={showJson}
        className="focus-ring -mt-1 mb-1 rounded text-xs text-zinc-400 underline hover:text-zinc-200"
      >
        {showJson ? "Hide JSON" : "Show JSON"}
      </button>
      {showJson && <CodeBlock language="json" code={json} />}
    </div>
  );
}
