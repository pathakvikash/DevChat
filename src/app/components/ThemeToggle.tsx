"use client";

import { Moon, Sun } from "lucide-react";
import { useTheme } from "@/app/components/ThemeProvider";

export default function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  const cls = (on: boolean) =>
    `flex flex-1 items-center justify-center gap-2 px-3 py-2 rounded-[var(--glass-radius-md)] text-sm font-medium transition ${on ? "glass-button-primary text-white" : "glass-button text-zinc-300"}`;
  return (
    <div className="flex items-center gap-2">
      <button type="button" aria-pressed={theme === "dark"} onClick={() => setTheme("dark")} className={cls(theme === "dark")}><Moon size={15} />Dark</button>
      <button type="button" aria-pressed={theme === "light"} onClick={() => setTheme("light")} className={cls(theme === "light")}><Sun size={15} />Light</button>
    </div>
  );
}
