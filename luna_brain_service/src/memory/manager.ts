import type { ObjectiveStore } from "../objectives/store.js";
import { BrainMemoryProvider } from "./provider.js";
import type { BrainMemoryStore } from "./store.js";
import type {
  BrainMemoryRecord,
  MemoryRecallRequest,
  RecalledMemory,
  RememberBrainMemoryInput,
  SessionSummaryRecord,
} from "./types.js";

/** Product ownership policy around the local Brain memory provider. */
export class BrainMemoryManager {
  readonly provider: BrainMemoryProvider;

  constructor(
    private readonly store: BrainMemoryStore,
    private readonly objectives: ObjectiveStore,
  ) {
    this.provider = new BrainMemoryProvider(store);
  }

  async remember(input: RememberBrainMemoryInput): Promise<BrainMemoryRecord> {
    if (input.scope === "objective") {
      const objective = this.objectives.getObjective(input.ownerId);
      if (!objective) throw new Error(`Unknown Objective: ${input.ownerId}`);
      if (objective.ownership !== "brain") {
        throw new Error(
          "External Objective memory is authoritative in its connector; Brain cannot create a local objective-memory copy",
        );
      }
    }
    return this.provider.remember(input);
  }

  recall(request: MemoryRecallRequest): Promise<RecalledMemory[]> {
    return this.provider.recall(request);
  }

  forget(id: string): Promise<boolean> {
    return this.provider.forget(id);
  }

  saveSessionSummary(summary: SessionSummaryRecord): void {
    this.store.saveSessionSummary(summary);
  }

  getSessionSummary(sessionId: string): SessionSummaryRecord | undefined {
    return this.store.getSessionSummary(sessionId);
  }

  deleteSessionData(sessionId: string): void {
    this.store.deleteSessionData(sessionId);
  }
}
