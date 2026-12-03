"use client";

import { DEFAULT_ANSWER_STYLE, type AnswerStyle } from "@/lib/answerStyle";
import { useSettings } from "@/app/settings/_sections/SettingsContext";

export default function AnswerStyleSection() {
  const { answerStyle, setAnswerStyle, settingsLoading, settingsLoadFailed } = useSettings();
  return <section className="glass-card rounded-[var(--glass-radius-xl)] p-5">
    <h2 className="mb-3 text-base font-semibold">Answer style</h2>
    <label htmlFor="answer-style" className="sr-only">Answer style</label>
    <select id="answer-style" value={answerStyle || DEFAULT_ANSWER_STYLE} onChange={(event) => setAnswerStyle(event.target.value as AnswerStyle)} disabled={settingsLoading || settingsLoadFailed} className="w-full glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm disabled:opacity-50">
      <option value="plain">Plain</option><option value="standard">Standard</option><option value="expert">Expert</option><option value="visual">Visual</option><option value="off">Off</option>
    </select>
    <p className="mt-2 text-xs text-zinc-500">{answerStyle === "visual" ? "Explanations use blocks you can open, not long text." : "Clear answers: plain words, answer first, says when it isn't sure."}</p>
  </section>;
}
