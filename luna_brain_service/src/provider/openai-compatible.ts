import type {
  ProviderClient,
  ProviderEvent,
  ProviderFinishReason,
  ProviderMessage,
  ProviderModelInfo,
  ProviderRequest,
  ProviderUsage,
} from "./types.js";

export interface OpenAICompatibleProviderOptions {
  baseUrl: string;
  accessToken: string;
  fetchImpl?: typeof fetch;
  headers?: Record<string, string>;
}

interface OpenAIStreamChunk {
  choices?: Array<{
    delta?: {
      content?: string | null;
      reasoning?: string | null;
      reasoning_content?: string | null;
      reasoning_details?: Array<{
        type?: string;
        text?: string | null;
        summary?: string | null;
      }>;
      tool_calls?: Array<{
        index?: number;
        id?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
    finish_reason?: string | null;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
    completion_tokens_details?: { reasoning_tokens?: number };
    cost?: number;
  };
  error?: { message?: string; code?: string | number };
}

export class ProviderHttpError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "ProviderHttpError";
  }
}

function normalizedBaseUrl(value: string): string {
  const url = new URL(value);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("provider baseUrl must use HTTP(S)");
  }
  return url.toString().replace(/\/$/, "");
}

function wireMessage(message: ProviderMessage): Record<string, unknown> {
  if (message.role === "tool") {
    if (!message.toolCallId) throw new Error("tool message requires toolCallId");
    return {
      role: "tool",
      tool_call_id: message.toolCallId,
      content: message.content ?? "",
    };
  }
  if (message.role === "assistant") {
    return {
      role: "assistant",
      content: message.content ?? null,
      ...(message.toolCalls?.length
        ? {
            tool_calls: message.toolCalls.map((call) => ({
              id: call.id,
              type: "function",
              function: { name: call.name, arguments: call.arguments },
            })),
          }
        : {}),
    };
  }
  return { role: message.role, content: message.content ?? "" };
}

function finishReason(value: string | null | undefined): ProviderFinishReason | undefined {
  switch (value) {
    case "stop":
      return "stop";
    case "tool_calls":
      return "tool_calls";
    case "length":
      return "length";
    case "content_filter":
      return "content_filter";
    case null:
    case undefined:
      return undefined;
    default:
      return "error";
  }
}

function usageFromWire(value: NonNullable<OpenAIStreamChunk["usage"]>): ProviderUsage {
  const prompt = Math.max(0, value.prompt_tokens ?? 0);
  const cached = Math.max(0, value.prompt_tokens_details?.cached_tokens ?? 0);
  const cost = value.cost;
  return {
    inputTokens: Math.max(0, prompt - cached),
    outputTokens: Math.max(0, value.completion_tokens ?? 0),
    ...(cached > 0 ? { cacheReadTokens: cached } : {}),
    ...(typeof value.completion_tokens_details?.reasoning_tokens === "number"
      ? { reasoningTokens: Math.max(0, value.completion_tokens_details.reasoning_tokens) }
      : {}),
    ...(typeof cost === "number" && Number.isFinite(cost) && cost >= 0
      ? { costMicros: Math.round(cost * 1_000_000) }
      : {}),
  };
}

function reasoningText(
  delta: NonNullable<NonNullable<OpenAIStreamChunk["choices"]>[number]["delta"]>,
): string {
  const details = delta.reasoning_details ?? [];
  const structured = details
    .map((detail) => detail.text ?? detail.summary ?? "")
    .filter(Boolean)
    .join("");
  if (structured) return structured;
  return delta.reasoning ?? delta.reasoning_content ?? "";
}

function retryableIdleStreamError(error: unknown): boolean {
  return (
    error instanceof ProviderHttpError &&
    error.message.toLowerCase().includes("upstream idle timeout exceeded")
  );
}

async function* sseData(response: Response): AsyncIterable<string> {
  if (!response.body) throw new ProviderHttpError("provider returned no response body", response.status);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      buffer = buffer.replace(/\r\n/g, "\n");
      let boundary: number;
      while ((boundary = buffer.indexOf("\n\n")) >= 0) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const data = frame
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("\n");
        if (data) yield data;
      }
      if (done) break;
    }
    const tail = buffer.trim();
    if (tail) {
      const data = tail
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart())
        .join("\n");
      if (data) yield data;
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * Minimal OpenAI-compatible streaming implementation for Brain Service.
 * It knows provider wire format but nothing about DSH or Luna Workspace tools.
 */
export class OpenAICompatibleProvider implements ProviderClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private modelCatalogPromise: Promise<Map<string, ProviderModelInfo>> | undefined;

  constructor(private readonly options: OpenAICompatibleProviderOptions) {
    this.baseUrl = normalizedBaseUrl(options.baseUrl);
    this.fetchImpl = options.fetchImpl ?? fetch;
    if (!options.accessToken.trim()) throw new Error("provider accessToken is required");
  }

  private async loadModelCatalog(signal?: AbortSignal): Promise<Map<string, ProviderModelInfo>> {
    if (this.modelCatalogPromise) return this.modelCatalogPromise;
    this.modelCatalogPromise = (async () => {
      const timeout = AbortSignal.timeout(10_000);
      const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
      try {
        const response = await this.fetchImpl(`${this.baseUrl}/models`, {
          headers: {
            authorization: `Bearer ${this.options.accessToken}`,
            accept: "application/json",
            ...this.options.headers,
          },
          signal: requestSignal,
        });
        if (!response.ok) return new Map();
        const payload = (await response.json()) as { data?: unknown[] };
        const catalog = new Map<string, ProviderModelInfo>();
        for (const raw of payload.data ?? []) {
          if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
          const row = raw as Record<string, unknown>;
          const id = typeof row.id === "string" ? row.id.trim() : "";
          if (!id) continue;
          const name = typeof row.name === "string" && row.name.trim() ? row.name.trim() : id;
          const topProvider =
            row.top_provider && typeof row.top_provider === "object" && !Array.isArray(row.top_provider)
              ? (row.top_provider as Record<string, unknown>)
              : undefined;
          const contextWindow = [
            row.context_length,
            row.context_window,
            row.contextWindow,
            topProvider?.context_length,
          ].find(
            (value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0,
          );
          const maxTokens = [
            row.max_output_tokens,
            row.max_tokens,
            topProvider?.max_completion_tokens,
          ].find(
            (value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0,
          );
          catalog.set(id, {
            id,
            name,
            ...(contextWindow ? { contextWindow: Math.floor(contextWindow) } : {}),
            ...(maxTokens ? { maxTokens: Math.floor(maxTokens) } : {}),
          });
        }
        return catalog;
      } catch (error) {
        if (signal?.aborted) throw error;
        return new Map();
      }
    })();
    return this.modelCatalogPromise;
  }

  async resolveModelInfo(model: string, signal?: AbortSignal): Promise<ProviderModelInfo | undefined> {
    const catalog = await this.loadModelCatalog(signal);
    return catalog.get(model);
  }

  async *stream(request: ProviderRequest): AsyncIterable<ProviderEvent> {
    const body = {
      model: request.model,
      messages: request.messages.map(wireMessage),
      stream: true,
      stream_options: { include_usage: true },
      ...(request.tools?.length
        ? {
            tools: request.tools.map((tool) => ({
              type: "function",
              function: {
                name: tool.name,
                description: tool.description,
                parameters: tool.parameters,
              },
            })),
          }
        : {}),
      ...(typeof request.temperature === "number" ? { temperature: request.temperature } : {}),
      ...(typeof request.maxTokens === "number" ? { max_tokens: request.maxTokens } : {}),
      ...(request.stop?.length ? { stop: request.stop } : {}),
    };

    for (let attempt = 0; attempt < 2; attempt += 1) {
      let emittedMeaningful = false;
      try {
        const response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${this.options.accessToken}`,
            "content-type": "application/json",
            accept: "text/event-stream",
            ...this.options.headers,
          },
          body: JSON.stringify(body),
          ...(request.signal ? { signal: request.signal } : {}),
        });
        if (!response.ok) {
          const detail = (await response.text()).slice(0, 4096);
          throw new ProviderHttpError(
            `provider HTTP ${response.status}${detail ? `: ${detail}` : ""}`,
            response.status,
          );
        }

        let terminal: ProviderFinishReason | undefined;
        let sawDone = false;
        for await (const data of sseData(response)) {
          if (data === "[DONE]") {
            sawDone = true;
            break;
          }
          let chunk: OpenAIStreamChunk;
          try {
            chunk = JSON.parse(data) as OpenAIStreamChunk;
          } catch {
            throw new ProviderHttpError("provider returned malformed SSE JSON", response.status);
          }
          if (chunk.error) {
            throw new ProviderHttpError(
              `provider stream error: ${chunk.error.message ?? String(chunk.error.code ?? "unknown")}`,
              response.status,
            );
          }
          if (chunk.usage) {
            emittedMeaningful = true;
            yield { type: "usage", usage: usageFromWire(chunk.usage) };
          }
          for (const choice of chunk.choices ?? []) {
            const reasoning = choice.delta ? reasoningText(choice.delta) : "";
            if (reasoning) {
              emittedMeaningful = true;
              yield { type: "reasoning.delta", text: reasoning };
            }
            const text = choice.delta?.content;
            if (text) {
              emittedMeaningful = true;
              yield { type: "text.delta", text };
            }
            for (const call of choice.delta?.tool_calls ?? []) {
              emittedMeaningful = true;
              yield {
                type: "tool.delta",
                callIndex: call.index ?? 0,
                ...(call.id ? { id: call.id } : {}),
                ...(call.function?.name ? { name: call.function.name } : {}),
                argumentsDelta: call.function?.arguments ?? "",
              };
            }
            const reason = finishReason(choice.finish_reason);
            if (reason) emittedMeaningful = true;
            terminal = reason ?? terminal;
          }
        }
        if (!sawDone && !terminal) {
          throw new ProviderHttpError("provider stream closed without a finish reason", response.status);
        }
        yield { type: "finish", reason: terminal ?? "stop" };
        return;
      } catch (error) {
        if (attempt === 0 && !emittedMeaningful && retryableIdleStreamError(error)) continue;
        throw error;
      }
    }
  }
}
