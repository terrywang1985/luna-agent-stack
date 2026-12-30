import type { BrainEvent, BrainRuntime } from "../contracts/brain-runtime.js";
import type { ProviderClient, ProviderUsage } from "../provider/types.js";
import type { AgentTool } from "../tools/types.js";

export interface HarnessCapabilities {
  persistentSession: boolean;
  toolCalling: boolean;
  cancellation: boolean;
  compaction: boolean;
  backgroundRun: boolean;
  reasoningEvents: boolean;
}

export interface HarnessCreateOptions {
  provider: ProviderClient;
  providerId: string;
  model: string;
  tools: AgentTool[];
  onUsage?: (usage: ProviderUsage) => void | Promise<void>;
  onActivity?: (event: BrainEvent) => void | Promise<void>;
  remainingOutputTokens?: () => number;
}

export interface HarnessFactory {
  readonly id: string;
  readonly capabilities: HarnessCapabilities;
  create(options: HarnessCreateOptions): BrainRuntime;
}
