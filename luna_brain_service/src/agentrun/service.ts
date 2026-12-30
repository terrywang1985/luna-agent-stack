import type { AgentRunLiveEvent, AgentRunRecord } from "./types.js";
import type { AgentRunRequest, AgentRunStarter } from "./launcher.js";
import { AgentRunCoordinator } from "./coordinator.js";

export class AgentRunService implements AgentRunStarter {
  constructor(
    private readonly starter: AgentRunStarter,
    private readonly coordinator: AgentRunCoordinator,
  ) {}

  start(request: AgentRunRequest): Promise<AgentRunRecord> {
    return this.starter.start(request);
  }

  get(runId: string): AgentRunRecord | undefined {
    return this.coordinator.get(runId);
  }

  list(limit?: number, mcpConnectionId?: string): AgentRunRecord[] {
    return this.coordinator.list(limit, mcpConnectionId);
  }

  events(runId: string, afterSeq?: number, limit?: number): AgentRunLiveEvent[] {
    return this.coordinator.events(runId, afterSeq, limit);
  }

  cancel(runId: string): Promise<AgentRunRecord> {
    return this.coordinator.cancel(runId);
  }
}
