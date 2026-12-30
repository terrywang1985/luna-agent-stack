import { createHash } from "node:crypto";
import {
  CONTEXT_WINDOW_EXCEEDED_CODE,
  ToolCallId,
  LlmAdapter,
  LlmError,
  type ContentBlock,
  type GenerateOptions,
  type LlmResolvedModelInfo,
  type Message,
  type StreamChunk,
} from "@deepseek-ai/dsh-llm";
import type {
  ProviderClient,
  ProviderEvent,
  ProviderMessage,
  ProviderRequest,
  ProviderUsage,
} from "../../provider/types.js";

export interface DshProviderAdapterOptions {
  client: ProviderClient;
  onUsage?: (usage: ProviderUsage) => void | Promise<void>;
  onActivity?: (
    event: { type: "provider.waiting" } | { type: "model.tool_building"; name?: string },
  ) => void | Promise<void>;
  remainingOutputTokens?: () => number;
  maxOutputTokensPerStep?: number;
  fallbackContextWindow?: number;
  maxContextWindow?: number;
}

function providerStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  const value = (error as { status?: unknown }).status;
  return typeof value === "number" && Number.isInteger(value) ? value : undefined;
}

function isContextWindowFailure(error: unknown): boolean {
  const message = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return [
    "context window",
    "context length",
    "context_length_exceeded",
    "maximum context",
    "max context",
    "prompt is too long",
    "prompt too long",
    "too many tokens",
    "token limit exceeded",
  ].some((needle) => message.includes(needle));
}

function textBlocks(blocks: ContentBlock[]): string {
  return blocks
    .filter((block) => block.type === "text")
    .map((block) => (block.type === "text" ? block.text : ""))
    .join("\n");
}

const PROVIDER_TOOL_NAME = /^[a-zA-Z0-9_-]{1,64}$/;

interface ToolNameAliases {
  toProvider: Map<string, string>;
  fromProvider: Map<string, string>;
}

function toolNameAliases(options: GenerateOptions): ToolNameAliases {
  const toProvider = new Map<string, string>();
  const fromProvider = new Map<string, string>();
  const used = new Set<string>();
  const reserved = new Set(
    (options.tools ?? [])
      .map((tool) => tool.name)
      .filter((name) => PROVIDER_TOOL_NAME.test(name)),
  );

  for (const tool of options.tools ?? []) {
    const original = tool.name;
    let alias = original;
    if (!PROVIDER_TOOL_NAME.test(alias)) {
      const base =
        original
          .replace(/[^a-zA-Z0-9_-]+/g, "_")
          .replace(/^_+|_+$/g, "") || "tool";
      alias = base.slice(0, 64);
      if (reserved.has(alias) || used.has(alias) || !PROVIDER_TOOL_NAME.test(alias)) {
        const suffix = `_${createHash("sha256").update(original).digest("hex").slice(0, 8)}`;
        alias = `${base.slice(0, 64 - suffix.length)}${suffix}`;
      }
    }
    if (used.has(alias)) {
      const suffix = `_${createHash("sha256").update(original).digest("hex").slice(0, 8)}`;
      alias = `${alias.slice(0, 64 - suffix.length)}${suffix}`;
    }
    used.add(alias);
    toProvider.set(original, alias);
    fromProvider.set(alias, original);
  }
  return { toProvider, fromProvider };
}

function providerMessages(message: Message, aliases: ToolNameAliases): ProviderMessage[] {
  if (message.role === "assistant") {
    const calls = message.content
      .filter((block) => block.type === "tool-call")
      .map((block) => {
        if (block.type !== "tool-call") throw new Error("unreachable");
        return {
          id: String(block.id),
          name: aliases.toProvider.get(block.name) ?? block.name,
          arguments: block.arguments,
        };
      });
    const content = textBlocks(message.content);
    return [
      {
        role: "assistant",
        content: content || null,
        ...(calls.length ? { toolCalls: calls } : {}),
      },
    ];
  }

  const toolResults = message.content.filter((block) => block.type === "tool-result");
  if (toolResults.length) {
    return toolResults.map((block) => {
      if (block.type !== "tool-result") throw new Error("unreachable");
      const unsupported = block.content.find((item) => item.type === "image");
      if (unsupported) throw new Error("image tool results are not supported by the B3 provider adapter yet");
      return {
        role: "tool",
        toolCallId: String(block.toolCallId),
        content: textBlocks(block.content),
      };
    });
  }

  if (message.content.some((block) => block.type === "image")) {
    throw new Error("image input is not supported by the B3 provider adapter yet");
  }
  return [{ role: message.role, content: textBlocks(message.content) }];
}

function requestFromDsh(
  options: GenerateOptions,
  aliases: ToolNameAliases,
  maxTokensCap?: number,
): ProviderRequest {
  const messages: ProviderMessage[] = [];
  if (options.system) messages.push({ role: "system", content: options.system });
  for (const message of options.messages) messages.push(...providerMessages(message, aliases));
  const requestedMaxTokens = typeof options.maxTokens === "number" ? options.maxTokens : undefined;
  const maxTokens = typeof maxTokensCap === "number"
    ? Math.min(requestedMaxTokens ?? maxTokensCap, maxTokensCap)
    : requestedMaxTokens;
  return {
    model: options.model,
    messages,
    ...(options.tools?.length
      ? {
          tools: options.tools.map((tool) => ({
            name: aliases.toProvider.get(tool.name) ?? tool.name,
            description: tool.description,
            parameters: tool.parameters,
          })),
        }
      : {}),
    ...(typeof options.temperature === "number" ? { temperature: options.temperature } : {}),
    ...(typeof maxTokens === "number" ? { maxTokens } : {}),
    ...(options.stop?.length ? { stop: options.stop } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  };
}

interface ToolAssembly {
  blockIndex: number;
  id: ReturnType<typeof ToolCallId>;
  name: string;
  arguments: string;
}

/** Maps the harness-neutral Brain provider seam into DSH's LlmAdapter seam. */
export class DshProviderAdapter extends LlmAdapter {
  constructor(private readonly options: DshProviderAdapterOptions) {
    super();
  }

  override async resolveModel(
    provider: string,
    model: string,
    signal?: AbortSignal,
  ): Promise<LlmResolvedModelInfo> {
    const resolved = await this.options.client.resolveModelInfo?.(model, signal);
    const discoveredContextWindow = resolved?.contextWindow ?? this.options.fallbackContextWindow;
    const contextWindow = discoveredContextWindow && this.options.maxContextWindow
      ? Math.min(discoveredContextWindow, this.options.maxContextWindow)
      : discoveredContextWindow;
    return {
      provider,
      id: model,
      name: resolved?.name ?? model,
      ...(contextWindow && contextWindow > 0
        ? { context: { contextWindow: Math.floor(contextWindow) } }
        : {}),
      ...(resolved?.maxTokens && resolved.maxTokens > 0
        ? { defaultMaxTokens: Math.floor(resolved.maxTokens) }
        : {}),
    };
  }

  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const aliases = toolNameAliases(options);
    let nextBlockIndex = 0;
    let reasoningIndex: number | undefined;
    let reasoning = "";
    let textIndex: number | undefined;
    let text = "";
    const tools = new Map<number, ToolAssembly>();
    let terminal: ProviderEvent & { type: "finish" } = { type: "finish", reason: "stop" };
    let toolBuildingAnnounced = false;
    await this.options.onActivity?.({ type: "provider.waiting" });
    const remainingOutputTokens = this.options.remainingOutputTokens?.();
    if (remainingOutputTokens !== undefined && remainingOutputTokens < 1) {
      throw new Error("AgentRun output-token budget exhausted before provider request");
    }
    const stepCap = this.options.maxOutputTokensPerStep;
    const requestCap = typeof remainingOutputTokens === "number" && typeof stepCap === "number"
      ? Math.min(remainingOutputTokens, stepCap)
      : remainingOutputTokens ?? stepCap;

    try {
      for await (const event of this.options.client.stream(requestFromDsh(options, aliases, requestCap))) {
        switch (event.type) {
        case "reasoning.delta": {
          if (reasoningIndex === undefined) {
            reasoningIndex = nextBlockIndex++;
            yield { type: "block-start", index: reasoningIndex, blockType: "reasoning" };
          }
          reasoning += event.text;
          yield { type: "reasoning-delta", index: reasoningIndex, text: event.text };
          break;
        }
        case "text.delta": {
          if (textIndex === undefined) {
            textIndex = nextBlockIndex++;
            yield { type: "block-start", index: textIndex, blockType: "text" };
          }
          text += event.text;
          yield { type: "text-delta", index: textIndex, text: event.text };
          break;
        }
        case "tool.delta": {
          const originalName = event.name
            ? aliases.fromProvider.get(event.name) ?? event.name
            : undefined;
          if (!toolBuildingAnnounced) {
            toolBuildingAnnounced = true;
            await this.options.onActivity?.({
              type: "model.tool_building",
              ...(originalName ? { name: originalName } : {}),
            });
          }
          let tool = tools.get(event.callIndex);
          if (!tool) {
            tool = {
              blockIndex: nextBlockIndex++,
              id: ToolCallId(event.id ?? `brain-call-${crypto.randomUUID()}`),
              name: originalName ?? "",
              arguments: "",
            };
            tools.set(event.callIndex, tool);
            yield { type: "block-start", index: tool.blockIndex, blockType: "tool-call" };
          }
          if (originalName) tool.name = originalName;
          tool.arguments += event.argumentsDelta;
          yield {
            type: "tool-call-delta",
            index: tool.blockIndex,
            id: tool.id,
            ...(originalName ? { name: originalName } : {}),
            argumentsDelta: event.argumentsDelta,
          };
          break;
        }
        case "usage":
          await this.options.onUsage?.(event.usage);
          yield {
            type: "usage",
            usage: {
              inputTokens: event.usage.inputTokens,
              outputTokens: event.usage.outputTokens,
              ...(event.usage.cacheReadTokens !== undefined
                ? { cacheReadTokens: event.usage.cacheReadTokens }
                : {}),
              ...(event.usage.reasoningTokens !== undefined
                ? { reasoningTokens: event.usage.reasoningTokens }
                : {}),
            },
          };
          break;
        case "finish":
          terminal = event;
          break;
        }
      }
    } catch (error) {
      if (isContextWindowFailure(error)) {
        const status = providerStatus(error);
        throw new LlmError(
          error instanceof Error ? error.message : String(error),
          CONTEXT_WINDOW_EXCEEDED_CODE,
          {
            cause: error,
            ...(status !== undefined ? { status } : {}),
          },
        );
      }
      throw error;
    }

    if (reasoningIndex !== undefined) {
      yield {
        type: "block-end",
        index: reasoningIndex,
        block: { type: "reasoning", text: reasoning },
      };
    }
    if (textIndex !== undefined) {
      yield { type: "block-end", index: textIndex, block: { type: "text", text } };
    }
    for (const [, tool] of [...tools.entries()].sort(([a], [b]) => a - b)) {
      if (!tool.name) throw new Error("provider tool call finished without a function name");
      yield {
        type: "block-end",
        index: tool.blockIndex,
        block: {
          type: "tool-call",
          id: tool.id,
          name: tool.name,
          arguments: tool.arguments,
        },
      };
    }

    switch (terminal.reason) {
      case "stop":
        yield { type: "finish", reason: { kind: "stop" } };
        return;
      case "tool_calls":
        yield { type: "finish", reason: { kind: "tool-calls" } };
        return;
      case "length":
        yield { type: "finish", reason: { kind: "max-tokens" } };
        return;
      default:
        yield {
          type: "finish",
          reason: {
            kind: "error",
            failure: {
              code: terminal.reason === "content_filter" ? "CONTENT_FILTER" : "PROVIDER_FINISH",
              message: `provider stopped with ${terminal.reason}`,
            },
          },
        };
    }
  }
}
