export interface ProviderToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface ProviderMessage {
  role: "system" | "user" | "assistant" | "tool";
  content?: string | null;
  toolCalls?: ProviderToolCall[];
  toolCallId?: string;
}

export interface ProviderTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ProviderRequest {
  model: string;
  messages: ProviderMessage[];
  tools?: ProviderTool[];
  temperature?: number;
  maxTokens?: number;
  stop?: string[];
  signal?: AbortSignal;
}

export interface ProviderUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  reasoningTokens?: number;
  /** Estimated/actual provider charge in millionths of one USD, when reported. */
  costMicros?: number;
}

export interface ProviderModelInfo {
  id: string;
  name?: string;
  contextWindow?: number;
  maxTokens?: number;
}

export type ProviderFinishReason =
  | "stop"
  | "tool_calls"
  | "length"
  | "content_filter"
  | "error";

export type ProviderEvent =
  | { type: "text.delta"; text: string }
  | { type: "reasoning.delta"; text: string }
  | {
      type: "tool.delta";
      callIndex: number;
      id?: string;
      name?: string;
      argumentsDelta: string;
    }
  | { type: "usage"; usage: ProviderUsage }
  | { type: "finish"; reason: ProviderFinishReason };

/** Harness-neutral model boundary used by Brain Service. */
export interface ProviderClient {
  stream(request: ProviderRequest): AsyncIterable<ProviderEvent>;
  resolveModelInfo?(model: string, signal?: AbortSignal): Promise<ProviderModelInfo | undefined>;
}
