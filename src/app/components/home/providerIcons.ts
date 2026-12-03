// Brand marks for the home page's provider chips; the paths live in src/lib/brandIcons.ts.
import { BRAND_ICONS } from "@/lib/brandIcons";

export const PROVIDER_ICON_PATHS = {
  anthropic: BRAND_ICONS.anthropic.path,
  openai: BRAND_ICONS.openai.path,
  googlegemini: BRAND_ICONS.googlegemini.path,
  openrouter: BRAND_ICONS.openrouter.path,
  nvidia: BRAND_ICONS.nvidia.path,
  ollama: BRAND_ICONS.ollama.path,
  claude: BRAND_ICONS.claude.path,
  opencode: BRAND_ICONS.opencode.path,
} as const;

export type ProviderIconKey = keyof typeof PROVIDER_ICON_PATHS;
