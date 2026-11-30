import { encode, decode } from "gpt-tokenizer";
import type { SystemPromptSections } from "./chat/buildSystemPrompt";

export interface TokenCountResult {
  usedTokens: number;
  maxContextTokens: number;
  contextPercent: number;
}

export interface TokenBreakdown {
  systemPrompt: number;
  conversationHistory: number;
  currentMessage: number;
  total: number;
}

/** Per-category breakdown used by the Context Details panel. Every
 *  category is the token count of the actual text the model sees in
 *  that bucket, not an estimate of overhead. */
export interface DetailedTokenBreakdown {
  base: number;
  instructions: number;
  persona: number;
  skills: number;
  tools: number;
  memory: number;
  compressed: number;
  main: number;
  kb: number;
  conversationHistory: number;
  currentMessage: number;
  total: number;
  sections: {
    base: string;
    instructions: string | null;
    persona: string | null;
    skills: string | null;
    tools: string | null;
    memory: string | null;
    compressed: string | null;
    kb: string | null;
  };
}

// Special-token strings such as <|endoftext|> count as plain text, not an encoding error.
const NO_SPECIALS = { disallowedSpecial: new Set<string>() };

export function countTokens(text: string): number {
  if (!text || text.trim().length === 0) return 0;
  try {
    return encode(text, NO_SPECIALS).length;
  } catch {
    return estimateTokens(text);
  }
}

/** `text` cut to at most `max` tokens; a "…cut…" marker (counted in the budget) shows where. */
export function cutTokens(text: string, max: number): string {
  const marker = "…cut…";
  try {
    const tokens = encode(text, NO_SPECIALS);
    if (tokens.length <= max) return text;
    const keep = max - encode(marker, NO_SPECIALS).length;
    if (keep < 0) return "";
    // A cut inside a multi-byte character decodes to U+FFFD; drop every one.
    return decode(tokens.slice(0, keep)).replace(/\uFFFD/g, "") + marker;
  } catch {
    return text.length > max * 3 ? text.slice(0, max * 3) + marker : text;
  }
}

export function estimateTokens(text: string): number {
  const words = text.trim().split(/\s+/).length;
  return Math.ceil(words * 1.3);
}

function historyTokensOf(messages: Array<{ role: string; content: string }>): number {
  return countTokens(messages.map((m) => `${m.role}: ${m.content}`).join("\n"));
}

function contextPercentOf(total: number, contextLength: number): number {
  return Math.min(100, Math.round((total / contextLength) * 100));
}

export async function calculateContextUsage(
  model: string,
  systemPrompt: string,
  messages: Array<{ role: string; content: string }>,
  currentMessage: string,
  contextLength: number,
  compressedSummary?: string | null
): Promise<TokenCountResult & { breakdown: TokenBreakdown }> {
  const systemTokens = countTokens(systemPrompt);

  // If compressed summary exists, use it instead of full history
  let historyTokens: number;

  if (compressedSummary && compressedSummary.trim().length > 0) {
    historyTokens = countTokens(`[Compressed History]: ${compressedSummary}`);
  } else {
    historyTokens = historyTokensOf(messages);
  }

  const currentTokens = countTokens(currentMessage);

  const total = systemTokens + historyTokens + currentTokens;
  const percent = contextPercentOf(total, contextLength);

  return {
    usedTokens: total,
    maxContextTokens: contextLength,
    contextPercent: percent,
    breakdown: {
      systemPrompt: systemTokens,
      conversationHistory: historyTokens,
      currentMessage: currentTokens,
      total,
    },
  };
}

/** Per-category token counter. The chat route and the context endpoint
 *  both produce the same numbers because both feed in the actual
 *  `SystemPromptSections` that gets sent to the model (or would be,
 *  in the context-panel case). */
export function calculateDetailedContextUsage(
  sections: SystemPromptSections,
  messages: Array<{ role: string; content: string }>,
  currentMessage: string,
  contextLength: number,
  compressedSummary?: string | null,
  toolSpecs = "",
): TokenCountResult & { breakdown: DetailedTokenBreakdown } {
  const base = countTokens([sections.base, sections.style].filter(Boolean).join("\n\n"));
  const instructions = sections.instructions ? countTokens(sections.instructions) : 0;
  const persona = sections.persona ? countTokens(sections.persona) : 0;
  const skills = sections.skills ? countTokens(sections.skills) : 0;
  // The apps list, the working-folder (or "sending data out") section and the folder tools' specs show under the tools figure.
  const tools = countTokens([sections.tools, sections.folder, sections.apps, toolSpecs].filter(Boolean).join("\n\n"));
  const memory = sections.memory ? countTokens(sections.memory) : 0;
  const compressed =
    sections.compressed && sections.compressed.trim().length > 0
      ? countTokens(sections.compressed)
      : compressedSummary && compressedSummary.trim().length > 0
        ? countTokens(`--- Compressed Conversation History ---\n${compressedSummary}`)
        : 0;
  const main = sections.main ? countTokens(sections.main) : 0;
  const kb = sections.kb ? countTokens(sections.kb) : 0;

  const historyTokens = compressed > 0 ? 0 : historyTokensOf(messages);

  const currentTokens = countTokens(currentMessage);

  const total =
    base +
    instructions +
    persona +
    skills +
    tools +
    memory +
    compressed +
    main +
    kb +
    historyTokens +
    currentTokens;

  const percent = contextPercentOf(total, contextLength);

  return {
    usedTokens: total,
    maxContextTokens: contextLength,
    contextPercent: percent,
    breakdown: {
      base,
      instructions,
      persona,
      skills,
      tools,
      memory,
      compressed,
      main,
      kb,
      conversationHistory: historyTokens,
      currentMessage: currentTokens,
      total,
      sections: {
        base: sections.base,
        instructions: sections.instructions,
        persona: sections.persona,
        skills: sections.skills,
        tools: sections.tools,
        memory: sections.memory,
        compressed: sections.compressed,
        kb: sections.kb,
      },
    },
  };
}

export function getContextStatus(percent: number): "healthy" | "warning" | "critical" {
  if (percent >= 85) return "critical";
  if (percent >= 60) return "warning";
  return "healthy";
}
