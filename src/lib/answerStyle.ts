export const ANSWER_STYLES = ["plain", "standard", "expert", "visual", "off"] as const;
export type AnswerStyle = (typeof ANSWER_STYLES)[number];

/** The saved `answerStyle` setting; anything unset or unknown is "standard". */
export function parseAnswerStyle(v: string | null | undefined): AnswerStyle {
  return (ANSWER_STYLES as readonly string[]).includes(v ?? "") ? (v as AnswerStyle) : "standard";
}
