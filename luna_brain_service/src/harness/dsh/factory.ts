import { DshProviderAdapter } from "./provider-adapter.js";
import { DshBrainRuntime } from "./runtime.js";
import { registerAgentTools } from "./tool-adapter.js";
import type { HarnessCreateOptions, HarnessFactory } from "../types.js";

export interface DshHarnessFactoryOptions {
  id?: string;
  persistenceRoot?: string;
  maxOutputTokensPerStep?: number;
  fallbackContextWindow?: number;
  maxContextWindow?: number;
}

export class DshHarnessFactory implements HarnessFactory {
  readonly id: string;
  readonly capabilities = {
    persistentSession: true,
    toolCalling: true,
    cancellation: true,
    compaction: true,
    backgroundRun: true,
    reasoningEvents: true,
  } as const;

  constructor(private readonly options: DshHarnessFactoryOptions = {}) {
    this.id = options.id?.trim() || "dsh";
  }

  create(options: HarnessCreateOptions): DshBrainRuntime {
    const adapter = new DshProviderAdapter({
      client: options.provider,
      ...(options.onUsage ? { onUsage: options.onUsage } : {}),
      ...(options.onActivity
        ? {
            onActivity: (event) => options.onActivity?.(event),
          }
        : {}),
      ...(options.remainingOutputTokens
        ? { remainingOutputTokens: options.remainingOutputTokens }
        : {}),
      maxOutputTokensPerStep: this.options.maxOutputTokensPerStep ?? 32_768,
      fallbackContextWindow: this.options.fallbackContextWindow ?? 131_072,
      ...(this.options.maxContextWindow
        ? { maxContextWindow: this.options.maxContextWindow }
        : {}),
    });

    return new DshBrainRuntime({
      adapter,
      providerRoute: `brain-${options.providerId}`,
      defaultModel: options.model,
      ...(this.options.persistenceRoot ? { persistenceRoot: this.options.persistenceRoot } : {}),
      ...(options.tools.length
        ? {
            async sessionSetup(agentCtx) {
              registerAgentTools(agentCtx, options.tools);
            },
          }
        : {}),
    });
  }
}
