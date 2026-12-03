import { createContext, useContext, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Check } from "lucide-react";
import { defineRegistry, useBoundProp } from "@json-render/react";
import { useResource } from "@/app/hooks/useResource";
import type { OrreryResult, RefreshSpec } from "@/lib/apps/types";
import { catalog } from "./catalog";
import { parseDataArtifact, type DataArtifactTable, type DataCell } from "./data";
import Chart from "./Chart";
import { parseOrreryArtifact, tableResultToData } from "./appData";
import { useLiveResult } from "@/app/hooks/useLiveResult";
import LiveBadge from "@/app/components/generativeUi/LiveBadge";
import AppLink from "@/app/components/generativeUi/AppLink";
import CandleChart from "@/app/components/generativeUi/CandleChart";
import DataTable from "@/app/components/generativeUi/DataTable";
import JobCard from "@/app/components/generativeUi/JobCard";
import Model3D from "@/app/components/generativeUi/Model3D";
import { KnowledgeIcon } from "./icons";
import { BrandIcon } from "@/app/components/BrandIcon";
import { isSafeKnowledgeImageSrc } from "./imageSource";

/** Loads a `type: "data"` artifact body so Chart/Table can reference a large result by
 *  id instead of inlining it. Kept out of Chart.tsx, which stays presentational. */
function useArtifactData(id: string | null | undefined) {
  const { data, loading, error } = useResource<{ table?: DataArtifactTable; orrery?: OrreryResult; refresh?: RefreshSpec }>(
    async () => {
      const res = await fetch(`/api/artifacts/${id}`);
      if (!res.ok) throw new Error(res.status === 404 ? "Data artifact not found" : `Request failed (${res.status})`);
      const artifact = (await res.json()) as { content: string };
      // An app result (timeseries/table) saved as an artifact is an OrreryResult, not columns/rows.
      const orrery = parseOrreryArtifact(artifact.content);
      // A table keeps its own `refresh` apart from `orrery`, so a Chart pointed at a table artifact still plots its columns.
      if (orrery?.type === "table") return { table: tableResultToData(orrery), refresh: orrery.refresh };
      if (orrery) return { orrery };
      return { table: parseDataArtifact(artifact.content) };
    },
    [id],
    { enabled: !!id },
  );
  return { table: data?.table ?? null, orrery: data?.orrery ?? null, refresh: data?.refresh, loading: !!id && loading, error };
}

const DataPending = () => <p className="text-xs text-zinc-500">Loading data…</p>;
const DataError = ({ error }: { error: Error }) => (
  <p className="text-xs text-red-400">Could not load data: {error.message}</p>
);

function toNumber(v: DataCell): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = String(v ?? "").replace(/,/g, "").trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function chartDataFrom(t: DataArtifactTable, labelColumn: string | null, valueColumn: string | null) {
  const li = Math.max(t.columns.indexOf(labelColumn ?? ""), 0);
  let vi = valueColumn ? t.columns.indexOf(valueColumn) : -1;
  // Default: first *other* column that holds numbers — the label column is
  // often numeric too (years, ids) and plotting it against itself is useless.
  if (vi < 0) vi = t.columns.findIndex((_, i) => i !== li && t.rows.some((r) => toNumber(r[i]) !== null));
  if (vi < 0) return [];
  return t.rows.map((r) => ({ label: String(r[li] ?? ""), value: toNumber(r[vi]) ?? 0 }));
}

// ponytail: hard row cap so a 100k-row artifact can't hang the chat bubble.
// Raise it or paginate if someone actually wants to scroll that far.
const MAX_TABLE_ROWS = 200;

function tableFrom(t: DataArtifactTable, columns: string[] | null) {
  const idx = columns?.length
    ? columns.map((c) => t.columns.indexOf(c)).filter((i) => i >= 0)
    : t.columns.map((_, i) => i);
  return {
    headers: idx.map((i) => t.columns[i]),
    rows: t.rows.slice(0, MAX_TABLE_ROWS).map((r) => idx.map((i) => (r[i] === null || r[i] === undefined ? "" : String(r[i])))),
    truncated: Math.max(t.rows.length - MAX_TABLE_ROWS, 0),
  };
}

/** Set by the submit handler: true only when a submit really went out. */
export const SubmitOutcomeContext = createContext<{ reset: () => void; sent: () => boolean }>({
  reset: () => {},
  sent: () => false,
});

/** A button with a handler is a one-shot submit: after the press it reads "Sent" and stays disabled. */
function SubmitButton({ label, secondary, emit, bound }: { label: string; secondary: boolean; emit: (e: string) => void; bound: boolean }) {
  const [sent, setSent] = useState(false);
  const reduce = useReducedMotion();
  const outcome = useContext(SubmitOutcomeContext);
  return (
    <button
      disabled={sent}
      onClick={async () => {
        outcome.reset();
        // emit is async at runtime (the handler is awaited) though typed void.
        await (emit("press") as unknown as Promise<void>);
        if (bound && outcome.sent()) setSent(true);
      }}
      className={`px-3 py-1.5 rounded-[var(--glass-radius-md)] text-sm font-medium transition-all border disabled:cursor-default ${
        secondary ? "glass-button text-zinc-300" : "glass-button-primary text-white"
      }`}
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={sent ? "sent" : "label"}
          className="inline-flex items-center gap-1.5"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduce ? 0 : 0.075 }}
        >
          {sent ? (
            <>
              <Check size={14} aria-hidden /> Sent
            </>
          ) : (
            label
          )}
        </motion.span>
      </AnimatePresence>
    </button>
  );
}

const HEADING_CLASSES: Record<1 | 2 | 3, string> = {
  1: "text-xl font-semibold text-zinc-900 dark:text-zinc-100",
  2: "text-lg font-semibold text-zinc-900 dark:text-zinc-100",
  3: "text-base font-medium text-zinc-800 dark:text-zinc-200",
};

type Variant = "default" | "success" | "warning" | "error";
type AlertVariant = "info" | "success" | "warning" | "error";

const BADGE_CLASSES: Record<Variant, string> = {
  default: "bg-zinc-800 text-zinc-300 border-zinc-700",
  success: "bg-emerald-950/60 text-emerald-400 border-emerald-900/50",
  warning: "bg-amber-950/60 text-amber-400 border-amber-900/50",
  error: "bg-red-950/60 text-red-400 border-red-900/50",
};

const ALERT_CLASSES: Record<AlertVariant, string> = {
  info: "border-blue-900/50 bg-blue-950/30 text-blue-300",
  success: "border-emerald-900/50 bg-emerald-950/30 text-emerald-300",
  warning: "border-amber-900/50 bg-amber-950/30 text-amber-300",
  error: "border-red-900/50 bg-red-950/30 text-red-300",
};

const SAFE_URL_RE = /^https?:\/\//i;

type KnowledgeTone = "blue" | "purple" | "green" | "amber" | "red" | "neutral";

const TONE_CLASSES: Record<KnowledgeTone, string> = {
  blue: "border-blue-200 bg-blue-50 text-blue-950 dark:border-blue-800/60 dark:bg-blue-950/40 dark:text-blue-100",
  purple: "border-violet-200 bg-violet-50 text-violet-950 dark:border-violet-800/60 dark:bg-violet-950/40 dark:text-violet-100",
  green: "border-emerald-200 bg-emerald-50 text-emerald-950 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-100",
  amber: "border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-100",
  red: "border-red-200 bg-red-50 text-red-950 dark:border-red-800/60 dark:bg-red-950/40 dark:text-red-100",
  neutral: "border-[var(--glass-border)] bg-[var(--glass-bg)] text-zinc-900 dark:text-zinc-100",
};

const TONE_ACCENT_CLASSES: Record<KnowledgeTone, string> = {
  blue: "border-l-blue-600 dark:border-l-blue-400",
  purple: "border-l-violet-600 dark:border-l-violet-400",
  green: "border-l-emerald-600 dark:border-l-emerald-400",
  amber: "border-l-amber-600 dark:border-l-amber-400",
  red: "border-l-red-600 dark:border-l-red-400",
  neutral: "border-l-zinc-500 dark:border-l-zinc-400",
};

const TabContext = createContext<{ active: string | null }>({ active: null });

export const { registry } = defineRegistry(catalog, {
  components: {
    Takeaway: ({ props }) => (
      <div className="my-3 rounded-[var(--glass-radius-md)] border border-cyan-300/70 bg-gradient-to-r from-teal-300 via-cyan-300 to-blue-300 px-4 py-3 text-slate-950 shadow-sm">
        <p className="mb-1 inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide">
          <KnowledgeIcon name={props.icon} size={14} />
          {props.label ?? "Core takeaway"}
        </p>
        <p className="text-sm font-semibold leading-5">{props.text}</p>
      </div>
    ),
    Stack: ({ children }) => <div className="space-y-2">{children}</div>,
    Title: ({ props }) => (
      <h2 className="my-2 inline-flex items-center gap-2 text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
        <BrandIcon brand={props.brand ?? ""} size={22} fallback={<KnowledgeIcon name={props.icon} size={22} />} />
        {props.text}
      </h2>
    ),
    Intro: ({ props }) => (
      <p className="my-2 border-l-4 border-cyan-600 pl-3 text-sm leading-6 text-zinc-700 dark:border-cyan-400 dark:text-zinc-300">
        {props.text}
      </p>
    ),
    Chips: ({ props }) => (
      <div className="my-2 flex flex-wrap gap-2">
        {props.items.map((item, i) => (
          <span
            key={`${item.label}-${i}`}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${TONE_CLASSES[(item.tone ?? "neutral") as KnowledgeTone]}`}
          >
            <BrandIcon brand={item.brand ?? ""} size={13} fallback={<KnowledgeIcon name={item.icon} size={13} />} />
            {item.label}
          </span>
        ))}
      </div>
    ),
    Expandable: ({ props, children }) => (
      <details
        open={props.defaultOpen ?? undefined}
        className={`my-2 rounded-[var(--glass-radius-md)] border border-l-4 px-3 py-2 ${TONE_CLASSES[(props.tone ?? "neutral") as KnowledgeTone]} ${TONE_ACCENT_CLASSES[(props.tone ?? "neutral") as KnowledgeTone]}`}
      >
        <summary className="cursor-pointer list-none">
          <span className="inline-flex items-center gap-1.5 font-semibold text-sm">
            <KnowledgeIcon name={props.icon} size={15} />
            {props.title}
          </span>
          {props.summary && <span className="ml-2 text-xs text-zinc-700 dark:text-zinc-300">{props.summary}</span>}
        </summary>
        <div className="mt-2 border-t border-current/10 pt-2">{children}</div>
      </details>
    ),
    Verdict: ({ props }) => {
      const label = props.answer === "depends" ? "Depends" : props.answer === "yes" ? "Yes" : "No";
      const tone = props.answer === "yes" ? "green" : props.answer === "no" ? "red" : "amber";
      return (
        <details className={`my-2 rounded-[var(--glass-radius-md)] border p-3 ${TONE_CLASSES[tone]}`}>
          <summary className="cursor-pointer list-none">
            <span className="inline-flex rounded-full border border-current/20 px-2.5 py-1 text-xs font-bold uppercase">{label}</span>
            <span className="ml-2 text-sm font-semibold">{props.headline}</span>
          </summary>
          <p className="mt-2 border-t border-current/10 pt-2 text-sm leading-5">{props.reason}</p>
        </details>
      );
    },
    Tabs: ({ props, children }) => {
      const [active, setActive] = useState(props.tabs[0]?.id ?? null);
      return (
        <TabContext.Provider value={{ active }}>
          <div className="my-2">
            <div role="tablist" aria-label="Tabs" className="flex flex-wrap gap-1 border-b border-[var(--glass-border)]">
              {props.tabs.map((tab, i) => (
                <button
                  key={tab.id}
                  role="tab"
                  id={`tab-${tab.id}`}
                  aria-selected={active === tab.id}
                  tabIndex={active === tab.id ? 0 : -1}
                  onClick={() => setActive(tab.id)}
                  onKeyDown={(event) => {
                    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                    event.preventDefault();
                    const delta = event.key === "ArrowRight" ? 1 : -1;
                    const next = (i + delta + props.tabs.length) % props.tabs.length;
                    setActive(props.tabs[next].id);
                    document.getElementById(`tab-${props.tabs[next].id}`)?.focus();
                  }}
                  className={`px-3 py-2 text-xs font-medium border-b-2 -mb-px ${
                    active === tab.id
                      ? "border-blue-500 text-blue-700 dark:text-blue-300"
                      : "border-transparent text-zinc-600 dark:text-zinc-400"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <div className="pt-3">{children}</div>
          </div>
        </TabContext.Provider>
      );
    },
    TabPanel: ({ props, children }) => {
      const { active } = useContext(TabContext);
      return active === props.tabId ? (
        <div role="tabpanel" aria-labelledby={`tab-${props.tabId}`} className="text-sm">
          {children}
        </div>
      ) : null;
    },
    Bento: ({ props, children }) => (
      <div
        className={`my-3 grid grid-cols-1 gap-3 ${props.columns === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}
      >
        {children}
      </div>
    ),
    BentoCell: ({ props, children }) => (
      <div
        className={`rounded-[var(--glass-radius-md)] border p-4 ${TONE_CLASSES[(props.tone ?? "neutral") as KnowledgeTone]} ${
          props.span === 2 ? "sm:col-span-2" : ""
        }`}
      >
        <BrandIcon brand={props.brand ?? ""} size={19} className="mb-2" fallback={<KnowledgeIcon name={props.icon} size={19} className="mb-2" />} />
        <p className="text-sm font-bold">{props.title}</p>
        {props.lead && <p className="mt-1 text-sm font-bold leading-5">{props.lead}</p>}
        {children && <div className="mt-2 space-y-2 text-sm">{children}</div>}
      </div>
    ),
    Steps: ({ props }) => (
      <ol className="relative my-3 space-y-3 before:absolute before:bottom-4 before:left-[15px] before:top-4 before:w-px before:bg-[var(--glass-border)]">
        {props.items.map((item, i) => (
          <li key={`${item.title}-${i}`} className="relative flex gap-3">
            <span className="z-10 flex size-8 shrink-0 items-center justify-center rounded-full border border-blue-300 bg-blue-100 text-sm font-bold text-blue-950 dark:border-blue-700 dark:bg-blue-950 dark:text-blue-100">
              {i + 1}
            </span>
            <div className="pt-1">
              <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">{item.title}</p>
              {item.detail && <p className="mt-1 text-sm leading-5 text-zinc-700 dark:text-zinc-300">{item.detail}</p>}
            </div>
          </li>
        ))}
      </ol>
    ),
    Flow: ({ props }) => (
      <div className="my-2 flex flex-wrap items-center gap-2">
        {props.steps.map((step, i) => (
          <div key={`${step.label}-${i}`} className="flex items-center gap-2">
            <span className={`inline-flex items-center gap-1.5 rounded-[var(--glass-radius-md)] border px-3 py-2 text-xs font-semibold ${TONE_CLASSES[(step.tone ?? "neutral") as KnowledgeTone]}`}>
              <KnowledgeIcon name={step.icon} size={13} />
              {step.label}
            </span>
            {i < props.steps.length - 1 && <span aria-hidden className="text-zinc-400">{"→"}</span>}
          </div>
        ))}
      </div>
    ),
    Image: ({ props }) =>
      isSafeKnowledgeImageSrc(props.src) ? (
        <figure className="my-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={props.src} alt={props.alt} className="max-h-96 w-full rounded-[var(--glass-radius-md)] object-contain" />
          {props.caption && <figcaption className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">{props.caption}</figcaption>}
        </figure>
      ) : (
        <p className="my-2 text-sm text-zinc-600 dark:text-zinc-400">
          {props.alt}
          {props.caption && <span className="ml-1">{props.caption}</span>}
        </p>
      ),
    Card: ({ props, children }) => (
      <div className="my-2 glass-card rounded-[var(--glass-radius-md)] overflow-hidden">
        <div className="px-4 py-3">
          {props.title && (
            <p className="text-sm font-semibold text-zinc-100 mb-1">{props.title}</p>
          )}
          {props.subtitle && (
            <p className="text-xs text-zinc-400 mb-2">{props.subtitle}</p>
          )}
          <div className="space-y-2">{children}</div>
        </div>
      </div>
    ),
    Heading: ({ props }) => {
      const level = (props.level ?? 2) as 1 | 2 | 3;
      const Tag = (`h${level}` as unknown) as "h1" | "h2" | "h3";
      return <Tag className={HEADING_CLASSES[level]}>{props.text}</Tag>;
    },
    Text: ({ props }) => <p className="text-sm text-zinc-700 dark:text-zinc-300">{props.content}</p>,
    Button: ({ props, emit, on }) => (
      <SubmitButton label={props.label} secondary={props.variant === "secondary"} emit={emit} bound={on("press").bound} />
    ),
    List: ({ props }) => (
      <ul className="list-disc list-inside text-sm text-zinc-700 dark:text-zinc-300 space-y-1">
        {props.items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    ),
    Badge: ({ props }) => (
      <span
        className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium border ${
          BADGE_CLASSES[(props.variant ?? "default") as Variant]
        }`}
      >
        {props.text}
      </span>
    ),
    Divider: () => <hr className="border-[var(--glass-border)] my-2" />,
    Alert: ({ props }) => (
      <div
        className={`rounded-[var(--glass-radius-md)] border px-4 py-3 text-sm ${
          ALERT_CLASSES[(props.variant ?? "info") as AlertVariant]
        }`}
      >
        {props.title && <p className="font-semibold mb-1">{props.title}</p>}
        <p>{props.message}</p>
      </div>
    ),
    Table: ({ props }) => {
      const { table, refresh, loading, error } = useArtifactData(props.dataArtifactId);
      const live = useLiveResult(props.dataArtifactId, refresh, "table");
      if (loading) return <DataPending />;
      if (error) return <DataError error={error} />;
      // Refreshed rows go through the same column pick and row cap as the first load.
      const shown = live.data ? tableResultToData(live.data) : table;
      const { headers, rows, truncated } = shown
        ? tableFrom(shown, props.columns ?? null)
        : { headers: props.headers ?? [], rows: props.rows ?? [], truncated: 0 };
      return (
        <div ref={live.attach}>
          {live.enabled && <LiveBadge state={live.state} onToggle={live.toggle} />}
          <DataTable headers={headers} rows={rows} truncated={truncated} />
        </div>
      );
    },
    Link: ({ props }) =>
      SAFE_URL_RE.test(props.href) ? (
        <a
          href={props.href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-blue-500 hover:underline break-all text-sm"
        >
          {props.label}
        </a>
      ) : (
        <span className="text-zinc-500 text-sm">{props.label}</span>
      ),
    Input: ({ props, bindings }) => {
      const [value, setValue] = useBoundProp(props.value, bindings?.value);
      return (
        <label className="block text-sm">
          <span className="block text-xs text-zinc-400 mb-1">{props.label}</span>
          <input
            value={value ?? ""}
            placeholder={props.placeholder ?? ""}
            onChange={(e) => setValue(e.target.value)}
            className="w-full glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm"
          />
        </label>
      );
    },
    Checkbox: ({ props, bindings }) => {
      const [checked, setChecked] = useBoundProp(props.checked ?? false, bindings?.checked);
      return (
        <label className="flex items-center gap-2 text-sm text-zinc-200 cursor-pointer">
          <input
            type="checkbox"
            checked={!!checked}
            onChange={(e) => setChecked(e.target.checked)}
            className="w-4 h-4 accent-blue-500 rounded border-[var(--glass-border)] bg-[var(--glass-bg)]"
          />
          {props.label}
        </label>
      );
    },
    Select: ({ props, bindings }) => {
      const [value, setValue] = useBoundProp(props.value, bindings?.value);
      return (
        <label className="block text-sm">
          <span className="block text-xs text-zinc-400 mb-1">{props.label}</span>
          <select
            value={value ?? ""}
            onChange={(e) => setValue(e.target.value)}
            className="w-full glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm"
          >
            <option value="" disabled>
              Select…
            </option>
            {props.options.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        </label>
      );
    },
    Chart: ({ props }) => {
      const { table, orrery, loading, error } = useArtifactData(props.dataArtifactId);
      const live = useLiveResult(props.dataArtifactId, orrery?.type === "timeseries" ? orrery.refresh : undefined, "timeseries");
      if (loading) return <DataPending />;
      if (error) return <DataError error={error} />;
      if (orrery?.type === "timeseries") {
        const type = props.type === "area" ? "area" : "line";
        return (
          <div ref={live.attach}>
            {live.enabled && <LiveBadge state={live.state} onToggle={live.toggle} />}
            <Chart type={type} title={props.title ?? orrery.title} series={live.data?.series ?? orrery.series} />
          </div>
        );
      }
      if (orrery) return <DataError error={new Error("This artifact is not a timeseries")} />;
      const data = table
        ? chartDataFrom(table, props.labelColumn ?? null, props.valueColumn ?? null)
        : props.data ?? [];
      return <Chart type={props.type} title={props.title} data={data} series={props.series} />;
    },
    CandleChart: ({ props }) => (
      <CandleChart
        symbol={props.symbol}
        interval={props.interval}
        dataArtifactId={props.dataArtifactId}
        candles={props.candles}
      />
    ),
    Model3D: ({ props }) => (
      <Model3D appId={props.appId} file={props.file} title={props.title} openLink={props.openLink} openParams={props.openParams} appName={props.appName} />
    ),
    AppLink: ({ props }) => <AppLink appId={props.appId} link={props.link} params={props.params} label={props.label} />,
    JobCard: ({ props }) => (
      <JobCard appId={props.appId} jobId={props.jobId} statusTool={props.statusTool} title={props.title} pollMs={props.pollMs} />
    ),
  },
  // Real handler is supplied by MessageContent's ActionProvider (per message).
  actions: { submit: async () => {} },
});
