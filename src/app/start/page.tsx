"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import OrreryMark from "@/app/components/OrreryMark";
import { useTheme } from "@/app/components/ThemeProvider";
import { fetchSettings, forgetProfile, saveSettings, sendSignupSource } from "@/app/hooks/useSettingsApi";
import { fetchModels } from "@/app/hooks/useModelsApi";
import { DEFAULT_ANSWER_STYLE, parseAnswerStyle, type AnswerStyle } from "@/lib/answerStyle";
import { pickDefaultModel } from "@/lib/defaultModel";
import { MAX_NAME, MODE_CHOICES, ONBOARDED_KEY, parseDefaultMode, parseUseCases, USE_CASES, type DefaultMode, type UseCaseId } from "@/lib/firstRun";
import type { ModelInfo } from "@/app/components/conversation/types";

// Four answers to the same question, so the choice is something you can read.
const STYLES: { id: AnswerStyle; label: string; sample: string }[] = [
  {
    id: DEFAULT_ANSWER_STYLE,
    label: "Visual",
    sample: "Answers as cards with icons, steps and a takeaway",
  },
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
    <label className="glass-card flex cursor-pointer flex-col gap-1 rounded-[var(--glass-radius-md)] p-4 has-[:checked]:outline-2 has-[:checked]:outline-green-500 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--glass-accent-strong)]">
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
  const [style, setStyle] = useState<AnswerStyle>(DEFAULT_ANSWER_STYLE);
  const [mode, setMode] = useState<DefaultMode>("chat");
  const [models, setModels] = useState<ModelInfo[] | null>(null);
  const [savedModel, setSavedModel] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Settings load: Continue and Finish wait for it (a late answer must not overwrite choices), and after a failed
  // load only fields the person touched are saved, so defaults never replace real saved values.
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const touched = useRef(new Set<string>());
  const [saveError, setSaveError] = useState(false); // a screen's save failed; the flow goes on
  const [leaveError, setLeaveError] = useState<string | null>(null); // the final save failed; where it was heading
  const body = useRef<HTMLDivElement>(null);

  const name = typedName ?? (savedName || session?.user?.name?.trim().split(/\s+/)[0] || "");

  useEffect(() => {
    sendSignupSource();
    fetchSettings()
      .then((s) => {
        setSavedName(typeof s.profileName === "string" ? s.profileName : "");
        setUseCases(parseUseCases(s.useCases));
        setStyle(parseAnswerStyle(s.answerStyle));
        setMode(parseDefaultMode(s.defaultMode as string | null));
        setSavedModel(s.defaultModel ?? null);
      })
      .catch(() => setLoadFailed(true))
      .finally(() => setLoaded(true));
    fetchModels().then(setModels).catch(() => setModels([]));
  }, []);

  // Each screen puts the cursor on its checked choice (or first field), so the keyboard works at once.
  useEffect(() => {
    const el = body.current;
    (el?.querySelector<HTMLElement>("input:checked") ?? el?.querySelector<HTMLElement>("input"))?.focus();
  }, [step]);

  const saveFor = (s: number): Record<string, string> => {
    const key = ["profileName", "useCases", "answerStyle", "defaultMode"][s];
    if (!key || (loadFailed && !touched.current.has(key))) return {};
    return {
      profileName: { profileName: name.trim().slice(0, MAX_NAME) },
      useCases: { useCases: JSON.stringify(useCases) },
      answerStyle: { answerStyle: style },
      defaultMode: { defaultMode: mode },
    }[key]!;
  };
  const touch = (key: string) => touched.current.add(key);

  async function go(delta: number) {
    if (busy || !loaded) return;
    const next = step + delta;
    if (next >= STEPS) return void finish("/");
    setBusy(true);
    try {
      await saveSettings(saveFor(step)); // kept even if the person quits here
      forgetProfile();
      setSaveError(false);
    } catch {
      setSaveError(true); // the flow goes on
    }
    setBusy(false);
    setStep(Math.max(0, next));
  }

  /** Saves this screen, marks the setup done (also when skipped) and leaves. The server stamps the date.
   *  If that fails the person stays here with Retry, or can go on to a new chat, which also ends the first-run state. */
  async function finish(to: string) {
    if (busy || !loaded) return;
    setBusy(true);
    setLeaveError(null);
    try {
      await saveSettings({ ...saveFor(step), onboarded: true });
      forgetProfile();
      try {
        localStorage.setItem(ONBOARDED_KEY, "1");
      } catch {}
      router.push(to);
    } catch {
      setLeaveError(to);
      setBusy(false);
    }
  }

  // Enter = continue with what is shown. Buttons and links keep Enter for themselves.
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Enter" && !e.repeat && !e.nativeEvent.isComposing && !(e.target as HTMLElement).closest("button, a, select")) {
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
        <button type="button" onClick={() => finish("/")} disabled={busy || !loaded} className="focus-ring rounded-full px-3 py-1.5 text-sm text-[var(--foreground)]/60 hover:text-[var(--foreground)]">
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
              <input aria-label="Your name" value={name} maxLength={MAX_NAME} onChange={(e) => { touch("profileName"); setTypedName(e.target.value); }} placeholder="Your name" className="glass-input w-full rounded-[var(--glass-radius-md)] px-4 py-3 text-base" />
            </>
          )}

          {step === 1 && (
            <fieldset>
              <legend className="mb-2 text-2xl font-bold">What will you mainly use Orrery for?</legend>
              <p className="mb-4 text-sm text-[var(--foreground)]/60">Pick any. They set the starter prompts you see. You can pick none.</p>
              <div className="grid grid-cols-2 gap-3">
                {USE_CASES.map((u) => (
                  <Tile key={u.id} name="use" value={u.id} title={u.label} checked={useCases.includes(u.id)} onChange={() => { touch("useCases"); setUseCases(useCases.includes(u.id) ? useCases.filter((x) => x !== u.id) : [...useCases, u.id]); }} />
                ))}
              </div>
            </fieldset>
          )}

          {step === 2 && (
            <fieldset>
              <legend className="mb-2 text-2xl font-bold">How should answers sound?</legend>
              <p className="mb-4 text-sm text-[var(--foreground)]/60">Same question, different styles: &ldquo;Why is the sky blue?&rdquo;</p>
              <div className="mb-4 flex gap-2">
                {STYLES.map((o) => (
                  <label key={o.id} className="flex-1 cursor-pointer">
                    <input type="radio" name="style" value={o.id} checked={style === o.id} onChange={() => { touch("answerStyle"); setStyle(o.id); }} className="peer sr-only" />
                    <span className="glass-button block rounded-[var(--glass-radius-md)] px-3 py-2 text-center text-sm peer-checked:outline-2 peer-checked:outline-green-500 peer-checked:font-semibold peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--glass-accent-strong)]">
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
                  <Tile key={m.id} name="mode" value={m.id} title={m.label} checked={mode === m.id} onChange={() => { touch("defaultMode"); setMode(m.id); }}>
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

        {saveError && !leaveError && (
          <p role="alert" className="mt-4 text-sm text-amber-500">Could not save this answer. You can go on and change it in Settings later.</p>
        )}
        {leaveError && (
          <p role="alert" className="mt-4 text-sm text-amber-500">
            Could not finish setup.{" "}
            <button type="button" onClick={() => finish(leaveError)} className="focus-ring rounded underline">Retry</button>{" "}
            or <Link href="/c/new" className="focus-ring rounded underline">Continue anyway</Link>
          </p>
        )}
        <div className="mt-8 flex items-center justify-between">
          <button type="button" onClick={() => go(-1)} disabled={step === 0 || busy} className="focus-ring flex items-center gap-1 rounded-full px-3 py-2 text-sm text-[var(--foreground)]/70 hover:text-[var(--foreground)] disabled:invisible">
            <ArrowLeft size={16} aria-hidden /> Back
          </button>
          <div className="flex items-center gap-3">
            <span className="hidden text-xs text-[var(--foreground)]/40 sm:inline">or press Enter</span>
            <button type="button" onClick={() => go(1)} disabled={busy || !loaded} className="focus-ring glass-button-primary flex items-center gap-2 rounded-[var(--glass-radius-md)] px-5 py-2.5 font-medium text-white disabled:opacity-50">
              {step === STEPS - 1 ? "Finish" : "Continue"} <ArrowRight size={16} aria-hidden />
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}
