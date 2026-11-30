"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ArrowLeft, Clock, ExternalLink, Loader2, MessageSquareText, XCircle } from "lucide-react";
import { appHomeHref } from "@/lib/apps/ui";
import { FILL_VALUE_MAX } from "@/lib/apps/suggest";

interface Item {
  title: string;
  subtitle?: string;
  variables?: string[];
  insert?: string;
  fill?: { tool: string; args: Record<string, unknown> };
  sig?: string;
}
interface Group { appId: string; appName: string; items: Item[]; error?: "timeout" | "unavailable" }
interface Row { item: Item; group: Group }

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--glass-accent-strong)]";

/** The composer's Prompts button label: the apps' own label when they agree, else "Suggestions". */
export function suggestLabel(apps: { suggest?: { label: string } }[]): string {
  const labels = new Set(apps.map((a) => a.suggest?.label).filter(Boolean));
  return labels.size === 1 ? [...labels][0]! : "Suggestions";
}

/**
 * Prompts from apps for the composer. Only the text typed into this popover's own search field goes to the server
 * (GET /api/apps/suggest?q=); the composer draft never does. Choosing a prompt inserts text, it never sends.
 * Everything from an app is rendered as React text.
 */
export default function AppSuggestPopover({
  apps,
  label,
  onInsert,
  onClose,
}: {
  apps: { id: string; name: string }[];
  label: string;
  onInsert: (text: string) => void;
  /** `refocus`: return focus to the composer (Esc), not on an outside click. */
  onClose: (refocus: boolean) => void;
}) {
  const uid = useId();
  const listId = `${uid}-list`;
  const [q, setQ] = useState("");
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [pending, setPending] = useState(true);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState(0);
  const [form, setForm] = useState<Row | null>(null);
  const [values, setValues] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [fillError, setFillError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const fieldRefs = useRef<(HTMLInputElement | null)[]>([]);
  const loaded = useRef(false);
  const fillCtrl = useRef<AbortController | null>(null);

  // Closing the popover (typing in the composer, Esc, an outside click) drops a fill still in flight: it never inserts.
  useEffect(() => () => fillCtrl.current?.abort(), []);

  // The first list loads at once; after that 250 ms after typing stops. Each keystroke aborts the request before it.
  useEffect(() => {
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/apps/suggest?q=${encodeURIComponent(q)}`, { signal: ctrl.signal });
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as { groups?: Group[] };
        loaded.current = true;
        setGroups(Array.isArray(data.groups) ? data.groups : []);
        setFailed(false);
        setActive(0);
      } catch {
        if (ctrl.signal.aborted) return;
        setFailed(true);
      }
      setPending(false);
    }, loaded.current ? 250 : 0);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q]);

  useEffect(() => {
    if (form) fieldRefs.current[0]?.focus();
    else searchRef.current?.focus();
  }, [form]);

  useEffect(() => {
    function outside(e: MouseEvent) {
      const t = e.target as Element;
      if (!rootRef.current?.contains(t) && !t.closest?.("[data-suggest-trigger]")) onClose(false);
    }
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [onClose]);

  const rows: Row[] = (groups ?? []).flatMap((group) => group.items.map((item) => ({ item, group })));
  const act = active < rows.length ? active : 0;
  const optionId = (i: number) => `${uid}-opt-${i}`;

  async function fill(row: Row, variables: Record<string, string>) {
    if (!row.item.fill) return;
    fillCtrl.current?.abort();
    const ctrl = new AbortController();
    fillCtrl.current = ctrl;
    setBusy(true);
    setFillError(null);
    try {
      const res = await fetch("/api/apps/suggest/fill", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          appId: row.group.appId,
          tool: row.item.fill.tool,
          args: row.item.fill.args,
          declared: row.item.variables ?? [],
          variables,
          sig: row.item.sig,
        }),
        signal: ctrl.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (ctrl.signal.aborted) return;
      if (!res.ok || typeof data.text !== "string") throw new Error(typeof data.error === "string" ? data.error : "");
      onInsert(data.text);
    } catch (e) {
      if (ctrl.signal.aborted) return;
      setFillError((e instanceof Error && e.message) || "Couldn't get the prompt. Try again.");
    } finally {
      if (fillCtrl.current === ctrl) {
        fillCtrl.current = null;
        if (!ctrl.signal.aborted) setBusy(false);
      }
    }
  }

  function choose(row: Row) {
    if (row.item.fill && row.item.variables?.length) {
      setValues(row.item.variables.map(() => ""));
      setFillError(null);
      setForm(row);
    } else if (row.item.insert !== undefined) onInsert(row.item.insert);
    else void fill(row, {});
  }

  /** Back to the list; a fill still in flight is dropped. */
  function back() {
    fillCtrl.current?.abort();
    fillCtrl.current = null;
    setBusy(false);
    setForm(null);
  }

  function submitForm() {
    if (!form || busy) return;
    void fill(form, Object.fromEntries((form.item.variables ?? []).map((name, i) => [name, values[i] ?? ""])));
  }

  const count = rows.length;
  const announce = groups === null ? "" : count ? `${count} prompt${count === 1 ? "" : "s"}` : "No matching prompts";
  const errors = (groups ?? []).filter((g) => g.error);

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-label={label}
      data-testid="app-suggest-popover"
      className="absolute bottom-full left-0 right-0 mb-2 flex max-h-80 flex-col overflow-hidden rounded-[var(--glass-radius-md)] glass-panel shadow-2xl z-50"
    >
      <div aria-live="polite" className="sr-only">{announce}</div>
      {form ? (
        // Esc anywhere in the form (fields, Back, Insert) goes back to the list.
        <div
          className="flex min-h-0 flex-col"
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            e.stopPropagation();
            back();
          }}
        >
          <div className="flex items-center gap-1.5 border-b border-[var(--glass-border)] px-3 py-1.5 text-[11px] text-zinc-400">
            <button
              type="button"
              onClick={back}
              aria-label={`Back to ${label.toLowerCase()}`}
              title="Back (Esc)"
              className={`flex h-6 w-6 items-center justify-center rounded-[var(--glass-radius-sm)] text-zinc-500 hover:bg-[var(--glass-bg-hover)] hover:text-[var(--foreground)] ${FOCUS}`}
            >
              <ArrowLeft size={14} />
            </button>
            <span className="truncate font-medium text-zinc-200">{form.item.title}</span>
            <span className="ml-auto shrink-0">Enter to insert · Esc to go back</span>
          </div>
          <div className="min-h-0 space-y-2 overflow-y-auto px-3 py-2">
            {(form.item.variables ?? []).map((name, i, all) => (
              <div key={name} className="flex flex-col gap-1">
                <label htmlFor={`${uid}-var-${i}`} className="text-xs text-zinc-400">{name}</label>
                <input
                  id={`${uid}-var-${i}`}
                  ref={(el) => { fieldRefs.current[i] = el; }}
                  value={values[i] ?? ""}
                  maxLength={FILL_VALUE_MAX}
                  onChange={(e) => setValues((v) => v.map((x, j) => (j === i ? e.target.value : x)))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      if (i === all.length - 1) submitForm();
                      else fieldRefs.current[i + 1]?.focus();
                    }
                  }}
                  className="glass-input w-full rounded-[var(--glass-radius-sm)] px-2.5 py-1.5 text-sm text-[var(--foreground)]"
                />
              </div>
            ))}
          </div>
          <div className="flex items-center justify-end gap-2 border-t border-[var(--glass-border)] px-3 py-2">
            {fillError && <p role="alert" className="mr-auto text-xs text-zinc-400"><XCircle size={12} aria-hidden className="mr-1 inline text-red-400" />{fillError}</p>}
            <button
              type="button"
              onClick={submitForm}
              disabled={busy}
              className={`flex h-8 items-center gap-1.5 rounded-[var(--glass-radius-md)] px-3 text-sm font-medium glass-button-primary text-white disabled:opacity-50 ${FOCUS}`}
            >
              {busy && <Loader2 size={14} aria-hidden className="animate-spin motion-reduce:animate-none" />}
              Insert
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="flex items-center gap-2 border-b border-[var(--glass-border)] px-3 py-1.5">
            <MessageSquareText size={14} aria-hidden className="shrink-0 text-zinc-500" />
            <input
              ref={searchRef}
              role="combobox"
              aria-label={`Search ${label.toLowerCase()}`}
              aria-expanded={count > 0}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={count > 0 ? optionId(act) : undefined}
              value={q}
              maxLength={200}
              placeholder={`Search ${label.toLowerCase()}…`}
              onChange={(e) => {
                setQ(e.target.value);
                setPending(true);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" && count > 0) {
                  e.preventDefault();
                  setActive((act + 1) % count);
                } else if (e.key === "ArrowUp" && count > 0) {
                  e.preventDefault();
                  setActive((act - 1 + count) % count);
                } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (rows[act] && !busy) choose(rows[act]);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  onClose(true);
                }
              }}
              className="min-w-0 flex-1 bg-transparent py-1 text-sm text-[var(--foreground)] outline-none placeholder:text-zinc-500"
            />
            {(pending || busy) && <Loader2 size={12} aria-hidden className="shrink-0 animate-spin text-zinc-500 motion-reduce:animate-none" />}
            <span className="hidden shrink-0 text-[11px] text-zinc-400 @md:inline">↑↓ · Enter to insert</span>
          </div>
          <div className="min-h-0 overflow-y-auto">
            <div role="listbox" id={listId} aria-label={label}>
              {(groups ?? []).filter((g) => g.items.length > 0).map((g) => (
                <div key={g.appId} role="group" aria-label={g.appName}>
                  {(groups ?? []).length > 1 && <div role="presentation" className="px-3 pt-2 pb-1 text-[11px] text-zinc-400">{g.appName}</div>}
                  {g.items.map((item) => {
                    const i = rows.findIndex((r) => r.item === item);
                    return (
                      <div
                        key={i /* app ids may repeat; the list is replaced whole on each load */}
                        id={optionId(i)}
                        role="option"
                        aria-selected={i === act}
                        onMouseEnter={() => setActive(i)}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => !busy && choose(rows[i])}
                        className={`flex cursor-pointer items-baseline gap-2 px-3 py-2 text-left transition ${i === act ? "bg-[var(--glass-bg-hover)]" : "hover:bg-[var(--glass-bg-hover)]"}`}
                      >
                        <span className="shrink-0 text-sm text-[var(--foreground)]">{item.title}</span>
                        {item.subtitle && <span className="min-w-0 truncate text-xs text-zinc-400">{item.subtitle}</span>}
                        <span className="ml-auto shrink-0 text-[11px] text-zinc-400">{g.appName}</span>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
            {groups === null && !failed && (
              <div className="flex items-center gap-2 px-3 py-2 text-xs text-zinc-400">
                <Loader2 size={12} aria-hidden className="animate-spin motion-reduce:animate-none" /> Loading prompts…
              </div>
            )}
            {failed && <div className="px-3 py-2 text-xs text-zinc-400">Couldn&apos;t load prompts. Try again.</div>}
            {groups !== null && !failed && count === 0 && <div className="px-3 py-2 text-xs text-zinc-400">No matching prompts</div>}
            {errors.map((g) => (
              <div key={g.appId} className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-zinc-400" data-testid={`suggest-error-${g.appId}`}>
                {g.error === "timeout" ? <Clock size={14} aria-hidden className="text-amber-400" /> : <XCircle size={14} aria-hidden className="text-red-400" />}
                {g.appName}: {g.error === "timeout" ? "Timed out" : "Unavailable"}
              </div>
            ))}
            {fillError && <p role="alert" className="px-3 py-1.5 text-xs text-zinc-400"><XCircle size={12} aria-hidden className="mr-1 inline text-red-400" />{fillError}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-3 border-t border-[var(--glass-border)] px-3 py-1.5 text-[11px]">
            {apps.map((a) => (
              <a
                key={a.id}
                href={appHomeHref(a.id)}
                target="_blank"
                rel="noopener noreferrer"
                className={`inline-flex items-center gap-1 rounded-[var(--glass-radius-sm)] text-zinc-400 hover:text-[var(--foreground)] ${FOCUS}`}
              >
                Manage in {a.name} <ExternalLink size={11} aria-hidden />
              </a>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
