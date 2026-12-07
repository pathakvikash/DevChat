import { BookOpen, Brain, Computer, FileCode, MessageSquare, Table2, Users, Workflow } from "lucide-react";

/** Orrery's own spaces. The sidebar links to the ones after Chat; the launcher shows all of them. */
export const CHAT_SPACE = { href: "/c/new", label: "Chat", Icon: MessageSquare };
export const NAV_SPACES = [
  { href: "/workflows", label: "Workflows", Icon: Workflow },
  { href: "/teams", label: "Teams", Icon: Users },
  { href: "/desktops", label: "Computer use", Icon: Computer },
  { href: "/tables", label: "Tables", Icon: Table2 },
  { href: "/artifacts", label: "Artifacts", Icon: FileCode },
  { href: "/kb", label: "Knowledge", Icon: BookOpen },
  { href: "/memory", label: "Memory", Icon: Brain },
];
