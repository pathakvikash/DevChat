export const ANSWER_STYLES = ["plain", "standard", "expert", "visual", "off"] as const;
export type AnswerStyle = (typeof ANSWER_STYLES)[number];
export const DEFAULT_ANSWER_STYLE: AnswerStyle = "visual";

/** The saved `answerStyle` setting; anything unset or unknown uses the default. */
export function parseAnswerStyle(v: string | null | undefined): AnswerStyle {
  return (ANSWER_STYLES as readonly string[]).includes(v ?? "") ? (v as AnswerStyle) : DEFAULT_ANSWER_STYLE;
}
