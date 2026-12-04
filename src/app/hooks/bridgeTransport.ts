"use client";

import { DefaultChatTransport, type ChatTransport, type UIMessage, type UIMessageChunk } from "ai";
import { BRIDGE_ORIGIN } from "@/lib/bridge/constants";
import { BRIDGE_MODEL_PREFIX, isBridgeLocalModel, isChromeAiModel } from "@/lib/bridge/constants";
import { chromeAiReason, streamChromeAi } from "@/lib/chromeAi";
import { checkChromeAi, setChromeAiProgress } from "@/app/hooks/useChromeAi";
import { getBrowserState } from "@/lib/browserBridge";
import { bridgeProblemText, blockedText, buildBridgeBody, routeLocalTurn, routeTurn, serverHostToolsMissing } from "@/lib/bridge/client";
import { serverListsModel } from "@/app/hooks/useModelsApi";
import { bridgeSnapshot, checkBridge, getBridgeFolder, readBridgeToken } from "@/app/hooks/useBridge";
import { foldersSnapshot, refetch as loadFolders } from "@/app/hooks/useFolders";

/** What the chat knows when a request goes out (the transport body ref in useChatTransport). */
export type RequestContext = {
  model?: string;
  systemPrompt?: string;
  reasoningEffort?: string | null;
  mode?: string;
  allowedTools?: string[];
};

/** A turn that went to the bridge: `useChat`'s onFinish reads it to save the turn. */
export type BridgeTurn = { model: string; continuing: boolean; startedAt: number; firstTokenAt?: number };

/**
 * One transport for useChat that picks the server or the local bridge per send. The server path is the existing
 * transport, untouched; the bridge path streams from the daemon on 127.0.0.1. Routing rule: `routeTurn` in lib/bridge/client.
 */
export function createRoutingTransport(opts: {
  server: ChatTransport<UIMessage>;
  getContext: () => RequestContext;
  onBridgeTurn: (turn: BridgeTurn) => void;
}): ChatTransport<UIMessage> {
  const bridge = new DefaultChatTransport<UIMessage>({
    api: `${BRIDGE_ORIGIN}/chat`,
    headers: () => ({ Authorization: `Bearer ${readBridgeToken() ?? ""}` }),
    // targetAddressSpace is not in the DOM typings: Chrome's opt-in for a public page to reach loopback.
    fetch: (input, init) => fetch(input, { ...init, targetAddressSpace: "loopback" } as RequestInit),
    prepareSendMessagesRequest: ({ id, messages }) => {
      const ctx = opts.getContext();
      // A folder is sent only while the bridge still lists it, so a removed one cannot be sent from stale storage.
      const picked = getBridgeFolder(id);
      const folder = picked && bridgeSnapshot().folders.some((f) => f.path === picked) ? picked : null;
      return {
        body: buildBridgeBody({
          messages,
          conversationId: id,
          model: ctx.model ?? "",
          mode: ctx.mode,
          allowedTools: ctx.allowedTools,
          folder,
          effort: ctx.reasoningEffort,
          system: ctx.systemPrompt,
        }),
      };
    },
  });

  // Starts a bridge turn: the page saves it later, with the timings noted here.
  const sendToBridge = async (model: string, options: Parameters<ChatTransport<UIMessage>["sendMessages"]>[0]) => {
    // A resume after an approval ends with the assistant message: the same row is rewritten when saved.
    const turn: BridgeTurn = { model, continuing: options.messages.at(-1)?.role === "assistant", startedAt: Date.now() };
    opts.onBridgeTurn(turn);
    return timed(turn, await bridge.sendMessages(options));
  };

  // Notes when the first text arrives, for the saved turn's timings.
  const timed = (turn: BridgeTurn, stream: ReadableStream<UIMessageChunk>, onEnd?: () => void) =>
    stream.pipeThrough(
      new TransformStream<UIMessageChunk, UIMessageChunk>({
        transform(chunk, controller) {
          if (chunk.type === "text-delta") turn.firstTokenAt ??= Date.now();
          controller.enqueue(chunk);
        },
        flush: onEnd,
      }),
    );

  return {
    async sendMessages(options) {
      const model = opts.getContext().model;
      if (model && isChromeAiModel(model)) {
        // Runs in this page: nothing goes to the server or the bridge, and the finished turn is saved through the bridge save path.
        const state = await checkChromeAi();
        const { connected, version } = getBrowserState();
        const reason = chromeAiReason(state, { inPanel: connected, extensionVersion: version, progress: null });
        if (reason) throw new Error(reason);
        const turn: BridgeTurn = { model, continuing: false, startedAt: Date.now() };
        opts.onBridgeTurn(turn);
        return timed(turn, streamChromeAi({ messages: options.messages, system: opts.getContext().systemPrompt, signal: options.abortSignal, onProgress: setChromeAiProgress }), () => void checkChromeAi());
      }
      if (model && isBridgeLocalModel(model)) {
        // Without a bridge token this is the server's business, exactly as before: no extra request, no probe.
        if (!readBridgeToken()) return opts.server.sendMessages(options);
        // The server's own model list says whether it can reach this model (Vercel cannot see this computer's Ollama).
        const serverHasModel = await serverListsModel(model);
        if (serverHasModel === true) return opts.server.sendMessages(options);
        await checkBridge(5_000);
        const s = bridgeSnapshot();
        const route = routeLocalTurn({ hasToken: true, serverHasModel, bridgeHasModel: s.models.some((m) => m.id === model), status: s.status });
        if (route.to === "blocked") throw new Error(blockedText(route, s.protocol));
        if (route.to === "server") return opts.server.sendMessages(options);
        return sendToBridge(model, options);
      }
      // Anything else but a claude-code/ model goes straight to the server, as before.
      if (!model?.startsWith(BRIDGE_MODEL_PREFIX)) return opts.server.sendMessages(options);

      if (!foldersSnapshot().loaded) await loadFolders();
      const noHostTools = serverHostToolsMissing(foldersSnapshot().data);

      await checkBridge(5_000);
      const s = bridgeSnapshot();
      const route = routeTurn({ model, noHostTools, status: s.status });
      if (route.to === "blocked") throw new Error(bridgeProblemText(route.status, s.protocol) ?? "Could not check whether this server can run Claude Code. Reload the page and try again.");
      if (route.to === "server") return opts.server.sendMessages(options);

      return sendToBridge(model, options);
    },
    reconnectToStream: (options) => opts.server.reconnectToStream(options),
  };
}
