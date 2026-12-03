import {
  BookOpen,
  Box,
  ChartColumnIncreasing,
  Check,
  Clock,
  Cloud,
  Code,
  Cpu,
  Database,
  GitBranch,
  Info,
  KeyRound,
  Layers,
  Network,
  Rocket,
  Search,
  Settings,
  Shield,
  Sparkles,
  Terminal,
  TriangleAlert,
  Users,
  Workflow,
  X,
  type LucideIcon,
} from "lucide-react";

export const KNOWLEDGE_ICON_NAMES = [
  "chart", "database", "box", "api", "rocket", "layers", "code", "terminal",
  "shield", "clock", "check", "x", "info", "warning", "book", "cloud",
  "cpu", "git", "users", "key", "search", "settings", "sparkles", "flow",
] as const;

export type KnowledgeIconName = (typeof KNOWLEDGE_ICON_NAMES)[number];

const ICONS: Record<KnowledgeIconName, LucideIcon> = {
  chart: ChartColumnIncreasing,
  database: Database,
  box: Box,
  api: Network,
  rocket: Rocket,
  layers: Layers,
  code: Code,
  terminal: Terminal,
  shield: Shield,
  clock: Clock,
  check: Check,
  x: X,
  info: Info,
  warning: TriangleAlert,
  book: BookOpen,
  cloud: Cloud,
  cpu: Cpu,
  git: GitBranch,
  users: Users,
  key: KeyRound,
  search: Search,
  settings: Settings,
  sparkles: Sparkles,
  flow: Workflow,
};

export function isKnowledgeIconName(name: unknown): name is KnowledgeIconName {
  return typeof name === "string" && Object.hasOwn(ICONS, name);
}

export function KnowledgeIcon({
  name,
  size = 16,
  className,
}: {
  name?: string | null;
  size?: number;
  className?: string;
}) {
  if (!isKnowledgeIconName(name)) return null;
  const Icon = ICONS[name];
  return <Icon aria-hidden="true" size={size} className={className} />;
}
