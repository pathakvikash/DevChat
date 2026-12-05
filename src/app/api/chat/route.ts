import {
  convertToModelMessages,
  generateId,
  streamText,
  createUIMessageStream,
  createUIMessageStreamResponse,
} from "ai";
import { folderToolSpecs } from "@/lib/files/folderTools";
import { chatFolderAccess } from "@/lib/files/readFiles";
import { pipeJsonRender } from "@json-render/core";
import { prisma } from "@/lib/db";
import { getModel } from "@/lib/models";
import { CHAT_ALLOWABLE_TOOLS, denyOpenApprovals, extractText, stripFileParts } from "@/lib/utils/messageParts";
import {
  buildSystemPrompt,
} from "@/lib/chat/buildSystemPrompt";
import {
  buildTools,
  resolveActiveToolIds,
  type ToolSet,
  type ToolMode,
} from "@/lib/chat/buildTools";
import { storedTaint, hasWebTextMarker } from "@/lib/chat/untrustedGate";
import { parseBrowserTab } from "@/lib/browserExtension";
import { askAfterExternalText, canStartSubAgents, messageAgentTool, runAgentTool, type SubAgentToolOptions } from "@/lib/chat/buildTools";
import {
  agentMessageModelText,
  agentPartRefused,
  parseOpenPanes,
  sendToChatTargets,
} from "@/lib/chat/agentMessages";
import { ignoredTextStep, nextStepSettings, specRetryNote } from "@/lib/chat/loopGuard";
import { safePersistAssistantMessage } from "@/lib/chat/persistAssistantMessage";
import { autoCompress, canAutoCompress } from "@/lib/chat/autoCompress";
import { liveSince } from "@/lib/liveSince";
import { normalizeMessageToolParts } from "@/lib/chat/normalizeToolParts";
import { dropCompressedMessages } from "@/lib/chat/dropCompressedMessages";
import { saveUserMessage } from "@/lib/chat/saveUserMessage";
import {
  friendlyProviderErrorMessage,
  formatMissingApiKeyMessage,
} from "@/lib/chat/providerErrors";
import { contextWindowFor } from "@/lib/chat/contextBudget";
import {
  claimQueued,
  queuedMarkerTransform,
  releaseUnshown,
  withInjected,
  type QueuedInjection,
  type QueuedMarker,
} from "@/lib/chat/queue";
import { resolveChatSettings } from "@/lib/chat/resolveChatSettings";
import { resolveModelCandidates } from "@/lib/chat/resolveModelCandidates";
import { cliProviderForModel, dropParkedRuns } from "@/lib/cliProviders";
import { detectionAvailable } from "@/lib/providerDetect";
import { folderGoneMessage, isAllowedFolder } from "@/lib/folders";
import { reasoningPlan, type ProviderOptions } from "@/lib/reasoning";
import { recordTrace, type TraceObservation } from "@/lib/observability";
import { afterResponse, labelMessageEval, recordMessageEval } from "@/lib/messageEval";
import { withFallback } from "@/lib/chat/fallbackModel";
import { providerOptionsFor } from "@/lib/chat/providerOptions";
import {
  estimatePromptTokens,
  shouldIncreaseContext,
  getNextContextTier,
} from "@/lib/contextManager";
import { requireUserId } from "@/lib/auth";
import { activeToolNames, appToolIds } from "@/lib/apps/chatTools";
import { listApps } from "@/lib/apps/registry";
import { SettingsDecryptError } from "@/lib/settings";
import { canUseHostTools, HOST_TOOLS_REFUSED } from "@/lib/hostAccess";
import { effectiveToolMode, isChatMode, MODE_POLICY, toolsWithAnsweredApproval } from "@/lib/chat/modes";

// A helper run can take minutes. 300 s is the most Vercel Hobby allows (with Fluid compute on), so on Vercel a helper
// near its own 5-minute limit can be cut off; a local server has no limit.
export const maxDuration = 300;

export async function POST(req: Request) {
  const requestStartedAt = Date.now();
  let traceRecorded = false;
  // The trace recorded for the streamed reply (finish, abort or the outer fallback), which the eval row follows.
  // A failure before the response exists (the catch below) has no saved reply, so it needs neither.
  let traceObs: TraceObservation | null = null;
  let traceId: Promise<string | null> = Promise.resolve(null);
  // Set by onFinish when the eval row is written; the after() callback reads it once the response has finished.
  let evalWritten: Promise<boolean> = Promise.resolve(false);
  const userId = await requireUserId();
  const {
    messages: bodyMessages,
    conversationId,
    model: bodyModel,
    modelAuto: bodyModelAuto,
    systemPrompt: bodySystemPrompt,
    temperature: bodyTemperature,
    ragContext,
    kbId: bodyKbId,
    attachments: bodyAttachments,
    searchProvider: bodySearchProvider,
    enabledTools: bodyEnabledTools,
    enabledSkills: bodyEnabledSkills,
    chatOnlyMode: bodyChatOnlyMode,
    memoryDisabled: bodyMemoryDisabled,
    autoCompressThreshold: bodyAutoCompressThreshold,
    maxToolCalls: bodyMaxToolCalls,
    mode: bodyMode,
    allowedTools: bodyAllowedTools,
    openPanes: bodyOpenPanes,
    browserTools: bodyBrowserTools,
    browserTab: bodyBrowserTab,
  } = await req.json();
  let messages = bodyMessages;
  // v6 UIMessages have parts, not content.
  const inputChars = () => {
    const last = messages?.at?.(-1);
    return last?.role === "user" ? extractText(last).length : undefined;
  };
  // A Claude Code card left open is closed when the chat sends anything that does not answer it.
  const lastParts = Array.isArray(messages) && messages.at(-1)?.role === "assistant" ? (messages.at(-1).parts ?? []) : [];
  const answeringCli = lastParts.some((p: any) => String(p?.approval?.id ?? "").startsWith("cli-"));
  // Only once the chat is known to be this user's: anyone can send any conversation id.
  let ownerVerified = false;
  const releaseCliRuns = () => {
    if (conversationId && ownerVerified) dropParkedRuns(conversationId);
  };
  // Anything unknown falls back to chat, the safest mode.
  const requestedMode: ToolMode = isChatMode(bodyMode) ? bodyMode : "chat";
  // Without AUTH_SECRET the SDK can't sign or verify approvals, so Ask would trust the browser's answers.
  const authMode = effectiveToolMode(requestedMode, !!process.env.AUTH_SECRET);
  if (authMode !== requestedMode) console.warn("[chat] AUTH_SECRET is unset: Ask runs as Chat, since approvals can't be verified.");
  let model: string | undefined = bodyModel;
  try {
    let compressedAt: Date | null = null;
    let parentId: string | null = null;
    if (conversationId) {
      const owned = await prisma.conversation.findUnique({
        where: { id: conversationId },
        select: { userId: true, compressedAt: true, parentId: true, parent: { select: { userId: true } } },
      });
      // A side chat is only ever read against a main chat of the same user.
      if (!owned || owned.userId !== userId || (owned.parent && owned.parent.userId !== userId)) {
        return new Response(JSON.stringify({ error: "Conversation not found" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }
      compressedAt = owned.compressedAt;
      parentId = owned.parentId;
      ownerVerified = true;
      if (!answeringCli) releaseCliRuns();
    }
    const [settings, summarized] = await Promise.all([
      resolveChatSettings({
        userId,
        conversationId,
        bodyModel,
        bodySystemPrompt,
        bodyTemperature,
        bodyKbId,
        bodySearchProvider,
        bodyEnabledTools,
        bodyEnabledSkills,
        bodyChatOnlyMode,
        bodyMemoryDisabled,
        bodyAutoCompressThreshold,
        bodyMaxToolCalls,
      }),
      // A client that missed the refresh after a compress (Stop, a dropped connection) still
      // holds the summarized messages; keep them out of the prompt next to the summary.
      compressedAt && Array.isArray(messages)
        ? prisma.message.findMany({
            where: {
              conversationId,
              ...liveSince(compressedAt).summarizedWhere,
              id: { in: messages.flatMap((m: { id?: string }) => (m?.id ? [m.id] : [])) },
            },
            select: { id: true },
          })
        : [],
    ]);
    messages = dropCompressedMessages(messages, summarized.map((m) => m.id));
    model = settings.model;
    const {
      searchProvider,
      explicitToolIds,
      skillIds,
      systemPrompt,
      temperature,
      topP,
      chatOnlyMode,
      memoryDisabled,
      fallbackModel,
      maxToolCalls,
      autoCompressThreshold,
      reasoningEffort,
      workingFolder,
    } = settings;
    if (settings.kind === "subagent") {
      return new Response(JSON.stringify({ error: "Sub-agent runs cannot be sent to directly" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }
    // A team's chats are driven by its run; a send here would race the runner.
    if (settings.kind === "team-lead" || settings.kind === "team-worker") {
      return new Response(JSON.stringify({ error: "Team chats cannot be sent to directly. Steer the team from its run page." }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }
    const openPanes = parseOpenPanes(bodyOpenPanes);
    if (!openPanes) {
      return new Response(JSON.stringify({ error: "openPanes must be up to 3 panes with an id, title and kind" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }
    // A malformed agent part, or one past the hop cap, is refused rather than dropped (dropping would leave its text unframed).
    if (Array.isArray(messages) && messages.some(agentPartRefused)) {
      return new Response(JSON.stringify({ error: "An agent message is malformed or past the limit. Answer the user directly." }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }
    // Side chats are read-only, whatever mode the request asks for.
    const toolMode: ToolMode = settings.kind === "side" ? "chat" : authMode;
    // `contextLength`/`kbId` are reassigned below (Ollama context bump, KB ownership check), so they stay `let`.
    let { contextLength, kbId } = settings;
    // `kbId` can come from an unvalidated client-supplied fallback inside
    // resolveChatSettings — verify it's actually owned by this user before
    // letting searchKnowledgeBase / the KB auto-inject read from it.
    if (kbId) {
      const kb = await prisma.knowledgeBase.findUnique({
        where: { id: kbId },
        select: { userId: true },
      });
      if (!kb || kb.userId !== userId) kbId = undefined;
    }

    const resolution = await resolveModelCandidates({
      requestedModel: model,
      fallbackModel,
      userId,
      // The page says the model is the auto-picked one; trusted only while it is still what the chat has saved.
      autoPicked: bodyModelAuto === true && bodyModel === settings.model,
    });
    if (!resolution.ok) {
      releaseCliRuns();
      return new Response(
        JSON.stringify({ error: formatMissingApiKeyMessage(resolution.missingKeyProvider) }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }
    model = resolution.model;
    const candidateModels = resolution.candidateModels;
    // CLI models run as the server's OS user; a fallback that is one is skipped below (getModel refuses it).
    const hostTools = await canUseHostTools(userId);
    // Also when this server cannot run CLIs at all (Vercel): getModel would throw below and the fallback loop would
    // quietly answer with a hosted model, so a CLI model is refused here, before any candidate is tried.
    if (cliProviderForModel(model) && (!hostTools || !detectionAvailable())) {
      releaseCliRuns();
      return new Response(
        JSON.stringify({
          error: hostTools
            ? "This model only runs when Orrery runs on your own machine. Pick another model, or use the local bridge."
            : `${HOST_TOOLS_REFUSED} Pick another model: this one runs on the server's own machine.`,
        }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      );
    }
    // A user without host access ignores a folder set before they lost it (they can't act on a "pick another" message).
    // Side chats inherit the parent's folder, so they get this check too.
    const folder = hostTools ? workingFolder : undefined;
    if (folder && !(await isAllowedFolder(userId, folder))) {
      releaseCliRuns();
      return new Response(JSON.stringify({ error: folderGoneMessage(folder) }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    let lastError: unknown;
    for (const servedModel of candidateModels) {
    let modelConfig: ReturnType<typeof getModel> | null = null;
    try {
      modelConfig = getModel(servedModel, resolution.creds, hostTools);
    } catch (e) {
      lastError = e;
      console.error(
        `[chat] model config unavailable for ${servedModel} — skipping fallback candidate`,
      );
      continue;
    }
    // Hosted models get provider-specific reasoning options; some reject temperature/top_p.
    const reasoning = reasoningPlan(servedModel, reasoningEffort);
    // Reasoning tokens count against the output cap, so leave room for the answer. Per candidate: a fallback
    // on another provider must not inherit the first one's default. An explicit user value always wins.
    const maxTokens = settings.maxTokens || (reasoning.providerOptions ? 32_000 : 8192);
    const useTools = modelConfig.supportsTools && !chatOnlyMode;
    const cliProvider = cliProviderForModel(servedModel);
    const activeToolIds = resolveActiveToolIds(explicitToolIds, skillIds);

    const { fileFolder, sendsOutGate, showFolder } = await chatFolderAccess({
      useTools,
      cli: !!cliProvider,
      folder,
      messages: bodyMessages,
      conversationId,
      parentId,
    });
    // One result for the prompt's section and the sendToChat tool. A gated chat gets none: a pane without the gate could carry file text out.
    // Approved apps: main chats with tools only. Side chats are read-only helpers and sub-agents never reach this route.
    const apps =
      useTools && settings.kind === "main"
        ? await listApps(userId).then((all) => all.filter((a) => a.kind !== "link")).catch((e) => {
            console.error("[apps] could not list apps:", e);
            return [];
          })
        : [];
    const userEmail = apps.length ? ((await prisma.user.findUnique({ where: { id: userId }, select: { email: true } }))?.email ?? "") : "";
    // The side-panel connector is attached: the page reads the tab for the model (see browserReadPage in buildTools).
    const browserTools = useTools && bodyBrowserTools === true;
    const browserTab = browserTools ? parseBrowserTab(bodyBrowserTab) : null;
    const agentTargets = sendToChatTargets(openPanes, conversationId ?? "", useTools && !sendsOutGate);
    const { text: finalSystemPrompt, sections } = await buildSystemPrompt({
      useTools,
      modelId: servedModel,
      mayFallBack: candidateModels.indexOf(servedModel) < candidateModels.length - 1,
      cli: !!cliProvider,
      systemPrompt,
      skillIds,
      activeToolIds,
      conversationId,
      kbId,
      ragContext,
      messages,
      memoryDisabled,
      userId,
      mode: toolMode,
      contextWindow: contextWindowFor(servedModel, modelConfig, contextLength),
      agentTargets,
      browserTab: browserTools ? (browserTab ?? { title: "", url: "" }) : undefined,
      fileFolder,
      sendsOutGate,
      showFolder,
      apps,
    });

    const sanitizedMessages = normalizeMessageToolParts(
      (Array.isArray(messages) ? messages : []).filter(
        (m: any) => m && m.role !== "compression",
      ),
    );
    
    if (conversationId) {
      const lastMsg = messages[messages.length - 1];
      if (lastMsg?.role === "user") {
        const userText = extractText(lastMsg);
        await saveUserMessage({
          conversationId,
          id: typeof lastMsg.id === "string" ? lastMsg.id : undefined,
          text: userText,
          parts: stripFileParts(lastMsg.parts || [{ type: "text", text: userText }]),
          attachments: bodyAttachments,
        });
      }
    }

    // External text in the STORED history (compression drops those results from the prompt, not their text from the summary).
    // A side chat carries its parent's transcript in its prompt, so the parent's outside text counts too.
    const tainted = useTools && (hasWebTextMarker(messages) || (await storedTaint(conversationId)) || (!!parentId && (await storedTaint(parentId))));
    // A tool answered in this request keeps needing approval for it (see toolsWithAnsweredApproval).
    const answeredNow = new Set(toolsWithAnsweredApproval(sanitizedMessages));
    const aiTools: ToolSet = useTools
      ? await buildTools({
          activeToolIds,
          searchProvider,
          conversationId,
          userId,
          mode: toolMode,
          memoryDisabled,
          agentTargets,
          browserTools,
          gateUntrusted: { tainted, webText: hasWebTextMarker(messages) },
          allowedTools: Array.isArray(bodyAllowedTools)
            ? bodyAllowedTools.filter((t: unknown): t is string => typeof t === "string" && !answeredNow.has(t))
            : [],
          contextWindow: contextWindowFor(servedModel, modelConfig, contextLength),
          workingFolder: fileFolder,
          askBeforeSendingOut: sendsOutGate,
          apps,
          userEmail,
        })
      : {};
    const appTools = appToolIds(apps, toolMode);

    const isOllama = servedModel.startsWith("ollama/");

    // Dynamic context management: estimate prompt tokens and bump the
    // Ollama context window before the request if we're approaching the
    // current tier limit.
    if (isOllama && conversationId) {
      const currentCtx = contextWindowFor(servedModel, modelConfig, contextLength);
      const promptTokens = estimatePromptTokens(
        finalSystemPrompt,
        sanitizedMessages,
        Object.keys(aiTools).length,
      );
      if (shouldIncreaseContext(promptTokens, currentCtx)) {
        const nextCtx = getNextContextTier(currentCtx);
        if (nextCtx) {
          contextLength = nextCtx;
          console.log(
            `[ctx] ${conversationId} prompt=${promptTokens} window=${currentCtx} → increased to ${nextCtx}`,
          );
          prisma.conversation
            .update({
              where: { id: conversationId },
              data: { contextLength: nextCtx },
            })
            .catch(() => {});
        }
      }
    }

    // CLI-backed models take effort/folder/mode as provider options. The folder is
    // re-checked every turn; chat mode is read-only there, agent mode may edit, and
    // Ask lets Claude Code ask per change (its allow-for-chat list rides along).
    if (!cliProvider) releaseCliRuns();
    const cliCwd = folder ?? "";
    const optionsFor = (modelId: string, cfg: ReturnType<typeof getModel>, plan: typeof reasoning) => (providerOptionsFor({
      modelId,
      numCtx: contextWindowFor(modelId, cfg, contextLength),
      temperature,
      topP,
      maxTokens,
      reasoningEffort,
      cwd: cliCwd,
      access: MODE_POLICY[toolMode].cli,
      conversationId: conversationId ?? "",
      userId,
      allowedTools: Array.isArray(bodyAllowedTools)
        ? bodyAllowedTools.filter((t: unknown): t is string => typeof t === "string" && CHAT_ALLOWABLE_TOOLS.has(t))
        : [],
    }) ?? plan.providerOptions) as ProviderOptions | undefined;
    const providerOptions = optionsFor(servedModel, modelConfig, reasoning);

    // Only main chats with tools get helpers. A helper runs on this same model, in this mode.
    if (canStartSubAgents(settings.kind, useTools) && conversationId) {
      const subAgents: SubAgentToolOptions = {
        userId,
        parentId: conversationId,
        model: modelConfig,
        mode: toolMode,
        workingFolder: folder,
        providerOptions,
        maxTokens,
        maxParallel: cliProvider ? 1 : 3,
        activeChildren: new Set<string>(),
      };
      aiTools.runAgent = askAfterExternalText(runAgentTool(aiTools, subAgents), tainted);
      aiTools.messageAgent = askAfterExternalText(messageAgentTool(aiTools, subAgents), tainted);
    }

    // Built after the tools, so a sub-agent's toModelOutput applies to saved history too.
    const modelMessages = await convertToModelMessages(sanitizedMessages, { tools: aiTools });

    // A last assistant message means this request continues it (a client-side tool round trip):
    // the reply must replace that message in the client and update its row, not add a copy.
    const lastIncoming = messages[messages.length - 1];
    const continuing = lastIncoming?.role === "assistant" ? lastIncoming : null;
    // The stream starts under this id and the reply is saved under it, so client and DB match.
    const assistantMessageId = continuing?.id ?? generateId();
    let partialText = "";
    // Captured from streamText's onFinish so the later createUIMessageStream onFinish,
    // which does the persisting, can still record real token usage.
    let capturedFinishEvent: { steps: any[]; totalUsage?: any } | null = null;
    // The next candidates, tried by the model wrapper only if this one fails before streaming anything.
    const fallbacks = candidateModels.slice(candidateModels.indexOf(servedModel) + 1).flatMap((id) => {
      try {
        const cfg = getModel(id, resolution.creds, hostTools);
        return [{ id, model: cfg.model, supportsTools: cfg.supportsTools, providerOptions: optionsFor(id, cfg, reasoningPlan(id, reasoningEffort)) }];
      } catch {
        return [];
      }
    });
    // Which candidate actually produced the stream: trace, cost and the saved message record this one.
    let actualModel = servedModel;
    // The first model that replaced the auto-picked one. Each step of a tool loop starts from the primary again, so
    // actualModel can flip back; this one does not.
    let replacedTo: string | undefined;
    // Always wrapped: a single candidate still gets the transient-error retry.
    const streamModel = withFallback(modelConfig.model, {
            primaryId: servedModel,
            fallbacks,
            onServed: (id) => {
              actualModel = id;
              // An auto-picked model that failed: keep the one that worked, unless the user changed it meanwhile.
              if (conversationId && resolution.autoPicked && id !== model && !replacedTo) {
                replacedTo = id;
                void prisma.conversation.updateMany({ where: { id: conversationId, model }, data: { model: id } }).catch(console.error);
              }
            },
            // Ollama rejected the prompt as bigger than num_ctx: move up a tier, as the pre-request check does.
            onContextOverflow: async (id) => {
              const nextCtx = id === servedModel && conversationId
                ? getNextContextTier(contextWindowFor(servedModel, modelConfig, contextLength))
                : null;
              if (!nextCtx || !conversationId) return null;
              contextLength = nextCtx;
              if (providerOptions && "ollama" in providerOptions && providerOptions.ollama?.options) (providerOptions.ollama.options as { num_ctx?: number }).num_ctx = nextCtx;
              console.log(`[ctx] ${conversationId} context overflow — retrying with ctx=${nextCtx}`);
              await prisma.conversation.update({ where: { id: conversationId }, data: { contextLength: nextCtx } });
              return nextCtx;
            },
          });
    const partialToolOutputs = new Map<string, { name: string; input: any; start: number }>();
    // Per-tool observations (name/input/output/latency) collected during streaming.
    const toolCallsSeen: { toolName: string; input?: any; output?: any; ok: boolean; latencyMs?: number }[] = [];
    let firstTokenAt: number | null = null;
    // streamText swallows a provider error before the first step; kept for the trace.
    let streamErrorMsg: string | null = null;
    // Queued messages delivered between steps, and their markers for the reply stream.
    const injected: QueuedInjection[] = [];
    const claimedIds: string[] = [];
    const pendingMarkers: QueuedMarker[] = [];
    // Visual answers: one rewrite per turn when the model's spec cannot render.
    let specRetried = false;
    const result = streamText({
      model: streamModel,
      system: finalSystemPrompt,
      messages: modelMessages,
      temperature: reasoning.allowSampling ? temperature : undefined,
      topP: reasoning.allowSampling ? topP : undefined,
      // Signs each approval request so a browser cannot change an approved tool's input.
      experimental_toolApprovalSecret: process.env.AUTH_SECRET || undefined,
      // Hard cap on response length: without it a looping model streams
      // indefinitely and leaves the request permanently pending.
      maxOutputTokens: maxTokens,
      prepareStep: async ({ steps, stepNumber, messages: stepMessages }) => {
        // Queued messages join the history before each step after the first. prepareStep's
        // messages apply to one step only, so the delivered ones are re-added on every step.
        if (conversationId && stepNumber > 0) {
          const claimed = await claimQueued(conversationId);
          // Stop came while the claim ran: no step will show these, so they go back.
          if (req.signal.aborted) {
            await releaseUnshown(claimed.map((q) => q.id), []);
          } else {
            for (const q of claimed) {
              claimedIds.push(q.id);
              const content = q.agent ? agentMessageModelText(q.agent, q.text) : q.text;
              injected.push({ at: stepMessages.length, message: { role: "user", content } });
              pendingMarkers.push({
                type: "data-queued-message",
                id: q.id,
                data: { queuedId: q.id, text: q.text, ...(q.agent ? { agent: q.agent } : {}) },
              });
            }
          }
        }
        // Forces a text-only step on a loop or the last allowed step, so a turn ends with an answer.
        const visualAnswers = (sections.style ?? "").includes("For explanations, comparisons, how-tos");
        const retryNote = visualAnswers && !specRetried ? specRetryNote(steps[steps.length - 1]) : null;
        if (retryNote) {
          specRetried = true;
          return { messages: [...withInjected(stepMessages, injected), { role: "user" as const, content: retryNote }], toolChoice: "none" as const };
        }
        const guard = nextStepSettings({
          steps,
          stepNumber,
          maxSteps: maxToolCalls,
          toolOnlyLimit: 3,
          forceTextAfterTools: visualAnswers ? ["webSearch"] : undefined,
        });
        // App tools are registered but inactive (their schemas stay out of the context) until loadAppTools ran
        // in the history or in an earlier step of this turn.
        const activeTools = activeToolNames({ allToolNames: Object.keys(aiTools), apps, appTools, history: sanitizedMessages, steps });
        if (!injected.length && !guard && !activeTools) return undefined;
        return {
          ...(injected.length ? { messages: withInjected(stepMessages, injected) } : {}),
          ...(activeTools ? { activeTools } : {}),
          ...guard,
        };
      },
      // Ends at maxToolCalls, or after a step with no tool results (nothing left to read).
      // The loop guard in prepareStep forces the answer; this stops only if a provider ignored that.
      stopWhen: ({ steps }) => {
        if (steps.length >= maxToolCalls) return true;
        if (ignoredTextStep(steps, 3)) return true;
        if (!specRetried && (sections.style ?? "").includes("For explanations, comparisons, how-tos") && specRetryNote(steps[steps.length - 1])) return false;
        const last = steps[steps.length - 1] as
          | { toolResults?: unknown[]; content?: Array<{ type: string }> }
          | undefined;
        if (!last) return true;
        const hadToolResult =
          (last.toolResults?.length ?? 0) > 0 ||
          (last.content ?? []).some((p) => (p as { type?: string }).type === "tool-result");
        return !hadToolResult;
      },
      tools: aiTools,
      toolChoice: "auto",
      maxRetries: 0,
      abortSignal: req.signal,
      ...(providerOptions ? { providerOptions } : {}),
      onChunk: ({ chunk }) => {
        if (chunk.type === "text-delta") {
          partialText += chunk.text;
          if (firstTokenAt === null) firstTokenAt = Date.now();
        } else if (chunk.type === "tool-call") {
          partialToolOutputs.set(chunk.toolCallId, {
            name: chunk.toolName,
            input: chunk.input ?? {},
            start: Date.now(),
          });
        } else if (chunk.type === "tool-result" && !chunk.preliminary) {
          const meta = partialToolOutputs.get(chunk.toolCallId);
          const latencyMs = meta?.start ? Date.now() - meta.start : undefined;
          toolCallsSeen.push({
            toolName: chunk.toolName,
            input: meta?.input,
            output: chunk.output,
            ok: true,
            latencyMs,
          });
        }
      },
      onError: ({ error }) => {
        streamErrorMsg ??= (error instanceof Error ? error.message : String(error)).slice(0, 500);
      },
      onFinish: (event) => {
        if (!conversationId) return;
        capturedFinishEvent = event;
        // Persistence happens in createUIMessageStream's onFinish below, on the
        // post-pipeJsonRender split — this raw text would reload as JSONL lines.
            const text = (event as { text?: string }).text ?? "";
            const stepCount = (event as { steps?: unknown[] }).steps?.length ?? 0;


        // ─── Record observability trace ──────────────────────────────────
        if (!traceRecorded) {
          traceRecorded = true;
          const ev = event as any;
          const tu = ev.totalUsage;
          const inTok = tu?.inputTokens ?? (ev.steps || []).reduce((s: number, st: any) => s + (st.usage?.inputTokens ?? 0), 0);
          const outTok = tu?.outputTokens ?? (ev.steps || []).reduce((s: number, st: any) => s + (st.usage?.outputTokens ?? 0), 0);
          const finishReason = (ev.finishReason as string) || (ev.finishReason === undefined ? "unknown" : String(ev.finishReason));
          let status: "success" | "error" | "aborted" | "truncated" = "success";
          if (finishReason === "abort") status = "aborted";
          else if (finishReason === "error" || streamErrorMsg) status = "error";
          else if (text.trim().length < 40 && stepCount > 1) status = "truncated";
          const obs: TraceObservation = {
            conversationId,
            userId,
            model: actualModel,
            promptTokens: inTok,
            completionTokens: outTok,
            latencyMs: Date.now() - requestStartedAt,
            firstTokenMs: firstTokenAt ? firstTokenAt - requestStartedAt : null,
            steps: stepCount,
            finishReason,
            status,
            inputChars: inputChars(),
            outputChars: text.length,
            toolCalls: toolCallsSeen,
            errorMsg: streamErrorMsg,
          };
          traceObs = obs;
          traceId = recordTrace(obs);
        }
      },
    });

    console.log(
      `[chat] model=${servedModel} tools=${Object.keys(aiTools).join(",")} ` +
        `kbId=${kbId || "none"} activeToolIds=${[...activeToolIds].join(",")} ` +
        `mode=${toolMode} chatOnlyMode=${chatOnlyMode} ` +
        `supportsTools=${modelConfig.supportsTools} useTools=${useTools}`,
    );

    // The AI SDK swallows stream errors into a generic "An error
    // occurred." by default so server error details aren't leaked to the
    // client. Auth failures happen mid-stream (after headers are already
    // sent, so the try/catch below never sees them) — surface a message
    // the user can actually act on instead of a silent/opaque toast.
    const onStreamError = (streamError: unknown) => {
      const rawMsg =
        streamError instanceof Error ? streamError.message : String(streamError);
      console.error(`[chat] stream error on ${servedModel}:`, rawMsg);
      return friendlyProviderErrorMessage(rawMsg, { servedModel, isOllama }) ?? rawMsg;
    };

    // Generative UI is always on, so every response goes through pipeJsonRender,
    // which splits prose from JSONL patches into `text`/`data-spec` parts.
    const response = createUIMessageStreamResponse({
      stream: createUIMessageStream({
        execute: ({ writer }) => {
          // The inner stream's onFinish runs after the inner stream closes, so it can't write
          // to it: it writes its "compressing" status to this outer one, which is still open.
          writer.merge(
            createUIMessageStream({
              execute: ({ writer: inner }) => {
                // `toUIMessageStream` needs its own onError: it turns `error` parts into
                // text itself, so createUIMessageStream's onError never sees them.
                inner.merge(
                  pipeJsonRender(
                    result
                      .toUIMessageStream({
                        onError: onStreamError,
                        // Tells the page which model answered, so it can note it and send that one next time.
                        messageMetadata: ({ part }) => part.type === "finish" && replacedTo ? { modelReplaced: { from: null, to: replacedTo } } : undefined,
                      })
                      .pipeThrough(queuedMarkerTransform(pendingMarkers)),
                  ),
                );
              },
              onError: onStreamError,
              generateId: () => assistantMessageId,
              // Starts the stream under the continued message's id and builds its parts from it.
              originalMessages: messages,
              // Runs on a normal finish, an error and an abort (Stop). It is the only place the
              // reply is saved, and it is awaited: the stream closes only after the save and
              // any auto-compress, so the client's refresh sees the new compressedAt.
              onFinish: async ({ messages: finishedMessages, isAborted }) => {
                if (!conversationId) return;
                if (!traceRecorded) {
                  traceRecorded = true;
                  const obs: TraceObservation = {
                    conversationId,
                    userId,
                    model: actualModel,
                    promptTokens: 0,
                    completionTokens: 0,
                    latencyMs: Date.now() - requestStartedAt,
                    firstTokenMs: firstTokenAt ? firstTokenAt - requestStartedAt : null,
                    finishReason: isAborted ? "abort" : "error",
                    status: isAborted ? "aborted" : "error",
                    errorMsg: streamErrorMsg ?? "Stream ended before any step finished",
                    inputChars: inputChars(),
                    outputChars: partialText.length,
                    toolCalls: toolCallsSeen,
                  };
                  traceObs = obs;
                  traceId = recordTrace(obs);
                }
                const last = finishedMessages[finishedMessages.length - 1];
                // Stopped before anything streamed: there is no reply to save.
                const nothingToSave = isAborted && !last?.parts.some((p) => p.type !== "step-start");
                // No captured event means the stream errored before finishing.
                const event = { steps: [], ...capturedFinishEvent };
                const saved =
                  !nothingToSave &&
                  (await safePersistAssistantMessage(event, {
                    conversationId,
                    model: actualModel,
                    systemPrompt: finalSystemPrompt,
                    messageId: assistantMessageId,
                    updateExisting: !!continuing,
                    // A stopped reply saves its open approval cards as denied, so they can't be answered later.
                    overrideParts: isAborted ? denyOpenApprovals(last?.parts ?? []) : (last?.parts ?? []),
                  }));
                // A claimed message counts as delivered only if the saved reply holds its marker;
                // a failed save releases every claim.
                await releaseUnshown(claimedIds, saved ? (last?.parts ?? []) : []).catch((e) =>
                  console.error("[queue] releasing unshown messages failed:", e),
                );
                // After the queue release so it never delays it; still awaited, or serverless could cut it off.
                if (saved && traceObs) {
                  evalWritten = recordMessageEval({ messageId: assistantMessageId, conversationId, traceId: (await traceId) ?? null, parts: last?.parts ?? [], status: traceObs.status, errorMsg: traceObs.errorMsg });
                  await evalWritten;
                }
                if (saved && canAutoCompress(event, isAborted)) {
                  const window = modelConfig ? contextWindowFor(servedModel, modelConfig, contextLength) : null;
                  await autoCompress(
                    conversationId,
                    autoCompressThreshold ?? 85,
                    window,
                    () =>
                    writer.write({ type: "data-compressing", data: true, transient: true }),
                    // What the folder adds to the sent prompt, which the estimate would miss.
                    [sections.folder, window && fileFolder ? await folderToolSpecs(fileFolder, window) : ""].filter(Boolean).join("\n") || undefined,
                  );
                }
              },
            }),
          );
        },
        onError: onStreamError,
      }),
    });

    // Stop: onFinish above saves the partial reply. This only records the trace, since
    // streamText's own onFinish doesn't run on an abort.
    if (conversationId && req.signal) {
      req.signal.addEventListener(
        "abort",
        () => {
          if (!traceRecorded) {
            traceRecorded = true;
            const obs: TraceObservation = {
              conversationId,
              userId,
              model: actualModel,
              promptTokens: 0,
              completionTokens: 0,
              latencyMs: Date.now() - requestStartedAt,
              firstTokenMs: firstTokenAt ? firstTokenAt - requestStartedAt : null,
              steps: undefined,
              finishReason: "abort",
              status: "aborted",
              inputChars: inputChars(),
              outputChars: partialText.length,
              toolCalls: toolCallsSeen,
            };
            traceObs = obs;
            traceId = recordTrace(obs);
          }
        },
        { once: true },
      );
    }

    // Labels the reply with a cheap model once the stream has finished; evalWritten is read then, not now.
    // An aborted turn is never labelled: the response closes before onFinish sets evalWritten.
    afterResponse(async () => {
      if (await evalWritten) await labelMessageEval(assistantMessageId, userId);
    });

    // Add debug headers visible in the browser network tab so you can
    // see what settings the server is actually using for this request.
    const debugHeaders = new Headers(response.headers);
    debugHeaders.set("X-Debug-Model", servedModel);
    debugHeaders.set("X-Debug-Tool-Mode", toolMode);
    // The tool list is internal detail: dev and test only.
    if (process.env.NODE_ENV !== "production") {
      debugHeaders.set("X-Debug-Supports-Tools", String(modelConfig.supportsTools));
      debugHeaders.set("X-Debug-Use-Tools", String(useTools));
      debugHeaders.set("X-Debug-Tools", Object.keys(aiTools).join(",") || "none");
    }

    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: debugHeaders,
    });
    }
    throw lastError ?? new Error("No usable model");
  } catch (error) {
    releaseCliRuns();
    console.error("Chat API error:", error);
    const msg = error instanceof Error ? error.message : "Failed to process chat request";
    if (!traceRecorded) {
      traceRecorded = true;
      recordTrace({
        conversationId,
        userId,
        model: model || bodyModel || "unknown",
        promptTokens: 0,
        completionTokens: 0,
        latencyMs: Date.now() - requestStartedAt,
        status: "error",
        errorMsg: msg,
        inputChars: inputChars(),
      });
    }
    return new Response(
      JSON.stringify({ error: msg }),
      {
        status: error instanceof SettingsDecryptError ? error.status : 500,
        headers: { "Content-Type": "application/json" },
      },
    );
  }
}
