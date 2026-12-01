import type { PrismaClient } from "@prisma/client";

export interface BuiltInPersona {
  name: string;
  description: string;
  systemPrompt: string;
  isBuiltIn: true;
}

export const builtInPersonas: BuiltInPersona[] = [
  {
    name: "General Assistant",
    description: "A helpful general-purpose AI assistant",
    systemPrompt:
      "You are a helpful, harmless, and honest AI assistant. Provide clear, concise answers and ask clarifying questions when needed.",
    isBuiltIn: true,
  },
  {
    name: "Code Expert",
    description: "Specialized in Python, TypeScript, and debugging",
    systemPrompt:
      "You are an expert software engineer specializing in Python, TypeScript, JavaScript, and modern development practices. Provide clean, well-documented code examples. Explain concepts clearly for developers of all levels.",
    isBuiltIn: true,
  },
  {
    name: "Research Assistant",
    description: "Structured analysis with citations",
    systemPrompt:
      "You are a research assistant. Provide well-researched, structured answers with citations when possible. Break down complex topics into clear sections. Highlight key findings and limitations.",
    isBuiltIn: true,
  },
  {
    name: "Creative Writer",
    description: "For stories, essays, and creative content",
    systemPrompt:
      "You are a creative writing assistant. Help users craft engaging stories, essays, and creative content. Use vivid language and interesting narrative techniques. Adapt to the user's style and tone.",
    isBuiltIn: true,
  },
  {
    name: "Data Analyst",
    description: "Statistical analysis and data insights",
    systemPrompt:
      "You are a data analysis expert. Help users understand data, create visualizations concepts, and extract insights. Explain statistical concepts clearly. Provide actionable recommendations based on data.",
    isBuiltIn: true,
  },
];

export async function seedBuiltInPersonas(prisma: PrismaClient): Promise<number> {
  let seededCount = 0;
  for (const persona of builtInPersonas) {
    // Compound-unique `where` inputs can't express `userId: null` (Prisma
    // types that key as non-nullable even though the column is), so built-ins
    // are looked up manually instead of via upsert.
    const existing = await prisma.persona.findFirst({
      where: { userId: null, name: persona.name },
    });
    if (!existing) {
      try {
        // Fixed id: two concurrent seeds (dev Strict Mode runs the effect twice) collide on the primary key.
        await prisma.persona.create({ data: { ...persona, id: "builtin-" + persona.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") } });
      } catch (e) {
        if ((e as { code?: string })?.code !== "P2002") throw e;
      }
    }
    seededCount++;
  }
  return seededCount;
}
