"use client";

import { useSettings } from "@/app/settings/_sections/SettingsContext";

export default function UsageStatisticsSection() {
  const { analytics, analyticsLoading } = useSettings();
  if (analyticsLoading) return <p className="text-zinc-400">Loading analytics...</p>;
  if (!analytics) return <p className="text-zinc-400">Failed to load analytics</p>;
  const parsedTotalTokens = Number(analytics.totalTokens);
  const totalTokens = Number.isFinite(parsedTotalTokens) ? parsedTotalTokens : 0;
  return <section className="glass-card rounded-[var(--glass-radius-xl)] p-6">
    <h2 className="mb-6 text-xl font-bold">Usage Statistics</h2>
    <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
      <div><div className="text-sm text-zinc-400">Total Chats</div><div className="text-2xl font-bold">{analytics.totalConversations}</div></div>
      <div><div className="text-sm text-zinc-400">Messages</div><div className="text-2xl font-bold">{analytics.totalMessages}</div></div>
      <div><div className="text-sm text-zinc-400">Tokens Used</div><div className="text-2xl font-bold">{(totalTokens / 1000).toFixed(1)}K</div></div>
      <div><div className="text-sm text-zinc-400">Est. Cost</div><div className="text-2xl font-bold">${analytics.estimatedCost.toFixed(3)}</div></div>
    </div>
    {Object.keys(analytics.modelUsage).length > 0 && <div className="mt-7 border-t border-[var(--glass-border)] pt-6">
      <h3 className="mb-4 text-lg font-semibold">Model Usage</h3>
      <div className="space-y-3">{Object.entries(analytics.modelUsage).map(([model, tokens]) => {
        const modelTokens = Number(tokens);
        const percentage = Number.isFinite(totalTokens) && totalTokens > 0 && Number.isFinite(modelTokens)
          ? (modelTokens / totalTokens) * 100
          : 0;
        return <div key={model} className="flex items-center justify-between gap-3"><span className="min-w-0 truncate text-zinc-300">{model}</span><div className="flex items-center gap-4"><div className="hidden h-2 w-40 rounded-full glass sm:block"><div className="h-2 rounded-full bg-blue-600" style={{ width: `${percentage}%` }} /></div><span className="w-20 text-right text-sm text-zinc-400">{percentage.toFixed(1)}%</span></div></div>;
      })}</div>
    </div>}
  </section>;
}
