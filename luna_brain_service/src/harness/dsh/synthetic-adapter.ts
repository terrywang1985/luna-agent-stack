import {
  ToolCallId,
  LlmAdapter,
  type GenerateOptions,
  type StreamChunk,
} from "@deepseek-ai/dsh-llm";

function hasToolResult(options: GenerateOptions): boolean {
  return options.messages.some((message) =>
    message.content.some((block) => block.type === "tool-result"),
  );
}

/**
 * Deterministic keyless adapter used only to validate the DSH core spine.
 * First request asks for one synthetic tool call; the next request completes.
 */
export class SyntheticToolAdapter extends LlmAdapter {
  calls = 0;

  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls += 1;

    if (!hasToolResult(options)) {
      const id = ToolCallId("synthetic-call-1");
      const args = JSON.stringify({ text: "hello-from-dsh" });
      yield { type: "block-start", index: 0, blockType: "tool-call" };
      yield {
        type: "tool-call-delta",
        index: 0,
        id,
        name: "synthetic_echo",
        argumentsDelta: args,
      };
      yield {
        type: "block-end",
        index: 0,
        block: {
          type: "tool-call",
          id,
          name: "synthetic_echo",
          arguments: args,
        },
      };
      yield {
        type: "usage",
        usage: { inputTokens: 8, outputTokens: 4 },
      };
      yield { type: "finish", reason: { kind: "tool-calls" } };
      return;
    }

    const text = "DSH_SYNTHETIC_OK";
    yield { type: "block-start", index: 0, blockType: "text" };
    yield { type: "text-delta", index: 0, text };
    yield {
      type: "block-end",
      index: 0,
      block: { type: "text", text },
    };
    yield {
      type: "usage",
      usage: { inputTokens: 12, outputTokens: 3 },
    };
    yield { type: "finish", reason: { kind: "stop" } };
  }
}

/** Adapter whose request remains active until DSH propagates cancellation. */
export class FailureProbeAdapter extends LlmAdapter {
  async *stream(_options: GenerateOptions): AsyncIterable<StreamChunk> {
    throw new Error(
      'provider HTTP 403: {"error":{"message":"This model is not available in your region.","code":403}}',
    );
  }
}

export class CancellationProbeAdapter extends LlmAdapter {
  private resolveStarted!: () => void;
  readonly started = new Promise<void>((resolve) => {
    this.resolveStarted = resolve;
  });
  aborted = false;

  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.resolveStarted();

    await new Promise<void>((resolve) => {
      if (options.signal?.aborted) {
        this.aborted = true;
        resolve();
        return;
      }

      options.signal?.addEventListener(
        "abort",
        () => {
          this.aborted = true;
          resolve();
        },
        { once: true },
      );
    });

    // DSH's LLM runtime normalizes an adapter that stops after abort into the
    // active cancellation path. No success chunks are emitted after abortion.
  }
}

/** Deterministic adapter that forces the real compaction plugin to run in tests. */
export class CompactionProbeAdapter extends LlmAdapter {
  normalCalls = 0;
  compactionCalls = 0;

  override resolveModel(provider: string, model: string) {
    return Promise.resolve({
      provider,
      id: model,
      name: model,
      context: { contextWindow: 256 },
    });
  }

  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const compacting = options.purpose === "compaction";
    if (compacting) this.compactionCalls += 1;
    else this.normalCalls += 1;

    const text = compacting
      ? "Synthetic checkpoint: preserve the previous turn and continue."
      : this.normalCalls === 1
        ? `FIRST_TURN_${"x".repeat(1_600)}`
        : "SECOND_TURN_OK";

    yield { type: "block-start", index: 0, blockType: "text" };
    yield { type: "text-delta", index: 0, text };
    yield { type: "block-end", index: 0, block: { type: "text", text } };
    yield {
      type: "usage",
      usage: compacting
        ? { inputTokens: 180, outputTokens: 70 }
        : { inputTokens: this.normalCalls === 1 ? 40 : 80, outputTokens: this.normalCalls === 1 ? 420 : 8 },
    };
    yield { type: "finish", reason: { kind: "stop" } };
  }
}
