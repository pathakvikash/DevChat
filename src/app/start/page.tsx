"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import OrreryMark from "@/app/components/OrreryMark";
import { useTheme } from "@/app/components/ThemeProvider";
import { fetchSettings, saveSettings } from "@/app/hooks/useSettingsApi";
import { fetchModels } from "@/app/hooks/useModelsApi";
import { parseAnswerStyle, type AnswerStyle } from "@/lib/answerStyle";
import { pickDefaultModel } from "@/lib/defaultModel";
import { MAX_NAME, MODE_CHOICES, parseDefaultMode, parseUseCases, USE_CASES, type DefaultMode, type UseCaseId } from "@/lib/firstRun";
import type { ModelInfo } from "@/app/components/conversation/types";

// Three answers to the same question, so the choice is something you can read.
const STYLES: { id: AnswerStyle; label: string; sample: string }[] = [
  {
    id: "plain",
    label: "Plain",
    sample:
      "The sky looks blue because air scatters blue light more than red light. Sunlight has every color in it. On the way down, the blue part bounces around in all directions, so you see blue wherever you look.",
  },
  {
    id: "standard",
    label: "Standard",
    sample:
      "Air molecules scatter short wavelengths of sunlight (blue) much more than long ones (red). That scattered blue light reaches your eyes from every direction, so the sky looks blue. At sunset the light crosses more air, the blue is scattered away, and red and orange are left.",
  },
  {
    id: "expert",
    label: "Expert",
    sample:
      "Rayleigh scattering: intensity goes as 1/λ⁴, so blue (about 450 nm) scatters roughly 5 to 6 times more than red (about 700 nm). Violet scatters more still, but the sun emits less of it, the upper atmosphere absorbs some, and the eye is less sensitive to it.",
  },
];

const THEMES = [
  { id: "dark", label: "Dark" },
  { id: "light", label: "Light" },
] as const;

const STEPS = 5;

/** One choice in a radio group, drawn as a tile. The real input stays focusable for the keyboard. */
function Tile({ name, value, checked, onChange, title, children }: { name: string; value: string; checked: boolean; onChange: () => void; title: string; children?: React.ReactNode }) {
  return (
    <label className="glass-card flex cursor-pointer flex-col gap-1 rounded-[var(--glass-radius-md)] p-4 has-[:checked]:outline-2 has-[:checked]:outline-green-500 has-[:focus-visible]:outline-offset-2">
      <input type={name === "use" ? "checkbox" : "radio"} name={name} value={value} checked={checked} onChange={onChange} className="sr-only" />
      <span className="flex items-center justify-between gap-2 text-sm font-semibold">
        {title}
        {checked && <Check size={16} className="text-green-500" aria-hidden />}
      </span>
      {children}
    </label>
  );
}

export default function StartPage() {
  const router = useRouter();
  const { data: session } = useSession();
  const { theme, setTheme } = useTheme();
  const [step, setStep] = useState(0);
  const [typedName, setTypedName] = useState<string | null>(null); // null until edited
  const [savedName, setSavedName] = useState("");
  const [useCases, setUseCases] = useState<UseCaseId[]>([]);
  const [style, setStyle] = useState<AnswerStyle>("standard");
  const [mode, setMode] = useState<DefaultMode>("chat");
  const [models, setModels] = useState<ModelInfo[] | null>(null);
  const [savedModel, setSavedModel] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const body = useRef<HTMLDivElement>(null);

  const name = typedName ?? (savedName || session?.user?.name?.trim().split(/\s+/)[0] || "");

  useEffect(() => {
    fetchSettings()
      .then((s) => {
        setSavedName(typeof s.profileName === "string" ? s.profileName : "");
        setUseCases(parseUseCases(s.useCases));
        setStyle(parseAnswerStyle(s.answerStyle));
        setMode(parseDefaultMode(s.defaultMode as string | null));
        setSavedModel(s.defaultModel ?? null);
      })
      .catch(() => {});
    fetchModels().then(setModels).catch(() => setModels([]));
  }, []);

  // Each screen puts the cursor on its checked choice (or first field), so the keyboard works at once.
  useEffect(() => {
    const el = body.current;
    (el?.querySelector<HTMLElement>("input:checked") ?? el?.querySelector<HTMLElement>("input"))?.focus();
  }, [step]);

  const saveFor = (s: number): Record<string, string> =>
    [
      { profileName: name.trim().slice(0, MAX_NAME) },
      { useCases: JSON.stringify(useCases) },
      { answerStyle: style },
      { defaultMode: mode },
      {},
    ][s];

  async function go(delta: number) {
    if (busy) return;
    const next = step + delta;
    if (next >= STEPS) return void finish("/");
    await saveSettings(saveFor(step)).catch(() => {}); // kept even if the person quits here
    setStep(Math.max(0, next));
  }

  /** Marks the setup done (also when skipped) and leaves. The server stamps the date. */
  async function finish(to: string, save = true) {
    setBusy(true);
    await fetch("/api/settings/keys", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...(save ? saveFor(step) : {}), onboarded: true }),
    }).catch(() => {});
    router.push(to);
  }

  // Enter = continue with what is shown. Buttons and links keep Enter for themselves.
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Enter" && !(e.target as HTMLElement).closest("button, a, select")) {
      e.preventDefault();
      void go(1);
    }
  }

  const usable = models?.filter((m) => !m.disabledReason) ?? [];
  const picked = models && usable.length ? pickDefaultModel(savedModel, usable) : null;
  const modelName = usable.find((m) => m.id === picked?.id)?.name ?? picked?.id;
  const rowClass = "glass-button flex w-full items-center justify-between gap-3 rounded-[var(--glass-radius-md)] px-4 py-3 text-left text-sm";

  return (
    <main onKeyDown={onKeyDown} className="flex min-h-screen flex-col items-center bg-[var(--background)] px-4 py-6 text-[var(--foreground)]">
      <div className="flex w-full max-w-xl items-center justify-between">
        <OrreryMark decorative size={28} />
        <button type="button" onClick={() => finish("/", false)} disabled={busy} className="focus-ring rounded-full px-3 py-1.5 text-sm text-[var(--foreground)]/60 hover:text-[var(--foreground)]">
          Skip setup
        </button>
      </div>

      <div className="flex w-full max-w-xl flex-1 flex-col justify-center py-8">
        <div role="img" aria-label={`Step ${step + 1} of ${STEPS}`} className="mb-6 flex gap-2">
          {Array.from({ length: STEPS }, (_, i) => (
            <span key={i} className={`h-1.5 flex-1 rounded-full ${i <= step ? "bg-green-500" : "bg-[var(--foreground)]/15"}`} />
          ))}
        </div>

        <div ref={body} key={step}>
          {step === 0 && (
            <>
              <h1 className="mb-2 text-2xl font-bold">What should we call you?</h1>
              <p className="mb-4 text-sm text-[var(--foreground)]/60">Orrery uses it to greet you and in its answers. You can leave it empty.</p>
              <input aria-label="Your name" value={name} maxLength={MAX_NAME} onChange={(e) => setTypedName(e.target.value)} placeholder="Your name" className="glass-input w-full rounded-[var(--glass-radius-md)] px-4 py-3 text-base" />
            </>
          )}

          {step === 1 && (
            <fieldset>
              <legend className="mb-2 text-2xl font-bold">What will you mainly use Orrery for?</legend>
              <p className="mb-4 text-sm text-[var(--foreground)]/60">Pick any. They set the starter prompts you see. You can pick none.</p>
              <div className="grid grid-cols-2 gap-3">
                {USE_CASES.map((u) => (
                  <Tile key={u.id} name="use" value={u.id} title={u.label} checked={useCases.includes(u.id)} onChange={() => setUseCases(useCases.includes(u.id) ? useCases.filter((x) => x !== u.id) : [...useCases, u.id])} />
                ))}
              </div>
            </fieldset>
          )}

          {step === 2 && (
            <fieldset>
              <legend className="mb-2 text-2xl font-bold">How should answers sound?</legend>
              <p className="mb-4 text-sm text-[var(--foreground)]/60">Same question, three ways: &ldquo;Why is the sky blue?&rdquo;</p>
              <div className="mb-4 flex gap-2" role="presentation">
                {STYLES.map((o) => (
                  <label key={o.id} className="flex-1 cursor-pointer">
                    <input type="radio" name="style" value={o.id} checked={style === o.id} onChange={() => setStyle(o.id)} className="peer sr-only" />
                    <span className="glass-button block rounded-[var(--glass-radius-md)] px-3 py-2 text-center text-sm peer-checked:outline-2 peer-checked:outline-green-500 peer-checked:font-semibold peer-focus-visible:outline-offset-2">
                      {o.label}
                    </span>
                  </label>
                ))}
              </div>
              <p aria-live="polite" className="glass-card min-h-36 rounded-[var(--glass-radius-md)] p-4 text-sm leading-relaxed">
                {STYLES.find((o) => o.id === style)?.sample}
              </p>
            </fieldset>
          )}

          {step === 3 && (
            <fieldset>
              <legend className="mb-2 text-2xl font-bold">How hands-on should Orrery be?</legend>
              <p className="mb-4 text-sm text-[var(--foreground)]/60">This is how new chats start. You can switch any chat later.</p>
              <div className="flex flex-col gap-3">
                {MODE_CHOICES.map((m) => (
                  <Tile key={m.id} name="mode" value={m.id} title={m.label} checked={mode === m.id} onChange={() => setMode(m.id)}>
                    <span className="text-sm text-[var(--foreground)]/60">{m.hint}</span>
                  </Tile>
                ))}
              </div>
            </fieldset>
          )}

          {step === 4 && (
            <>
              <fieldset>
                <legend className="mb-2 text-2xl font-bold">Make it yours</legend>
                <div className="mb-6 grid grid-cols-2 gap-3">
                  {THEMES.map((t) => (
                    <Tile key={t.id} name="theme" value={t.id} title={t.label} checked={theme === t.id} onChange={() => setTheme(t.id)} />
                  ))}
                </div>
              </fieldset>
              <div className="flex flex-col gap-2">
                {models === null ? null : modelName ? (
                  <p className={rowClass}>
                    <span>Model</span>
                    <span className="text-[var(--foreground)]/60">{modelName}</span>
                  </p>
                ) : (
                  <button type="button" onClick={() => finish("/settings#providers")} className={rowClass}>
                    <span>No model yet. Connect a model</span>
                    <ArrowRight size={16} aria-hidden />
                  </button>
                )}
                <button type="button" onClick={() => finish("/settings#browser")} className={rowClass}>
                  <span>Add Orrery to your browser</span>
                  <ArrowRight size={16} aria-hidden />
                </button>
              </div>
              <p className="mt-4 text-sm text-[var(--foreground)]/60">You can change all of this in Settings.</p>
            </>
          )}
        </div>

        <div className="mt-8 flex items-center justify-between">
          <button type="button" onClick={() => go(-1)} disabled={step === 0 || busy} className="focus-ring flex items-center gap-1 rounded-full px-3 py-2 text-sm text-[var(--foreground)]/70 hover:text-[var(--foreground)] disabled:invisible">
            <ArrowLeft size={16} aria-hidden /> Back
          </button>
          <div className="flex items-center gap-3">
            <span className="hidden text-xs text-[var(--foreground)]/40 sm:inline">or press Enter</span>
            <button type="button" onClick={() => go(1)} disabled={busy} className="glass-button-primary flex items-center gap-2 rounded-[var(--glass-radius-md)] px-5 py-2.5 font-medium text-white disabled:opacity-50">
              {step === STEPS - 1 ? "Finish" : "Continue"} <ArrowRight size={16} aria-hidden />
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}
