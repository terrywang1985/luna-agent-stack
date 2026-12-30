import type { ConnectionManager } from "../connections/manager.js";
import { AgentRunCoordinator } from "./coordinator.js";
import type {
  AgentRunBudget,
  AgentRunContextSnapshot,
  AgentRunRecord,
  ExternalContextRef,
} from "./types.js";

export interface AgentRunRequest {
  runId?: string;
  sessionId?: string;
  harness?: string;
  objectiveId?: string;
  mcp?: {
    connectionId: string;
    allowedTools: string[];
  };
  provider: {
    connectionId: string;
    model?: string;
  };
  sourceRef?: ExternalContextRef;
  instruction: string;
  policy?: string;
  context: AgentRunContextSnapshot;
  budget: AgentRunBudget;
}

export interface AgentRunStarter {
  start(request: AgentRunRequest): Promise<AgentRunRecord>;
}

/** Product-safe facade: public callers supply connection ids, never credentials. */
export class AgentRunLauncher implements AgentRunStarter {
  constructor(
    private readonly coordinator: AgentRunCoordinator,
    private readonly connections: ConnectionManager,
  ) {}

  async start(request: AgentRunRequest): Promise<AgentRunRecord> {
    if (!request.instruction.trim()) throw new Error("AgentRun instruction is required");
    const provider = this.connections.resolveProviderRunConnection(
      request.provider.connectionId,
      request.provider.model,
    );
    const mcp = request.mcp
      ? await this.connections.resolveMcpRunConnection(
          request.mcp.connectionId,
          request.mcp.allowedTools,
        )
      : undefined;
    return this.coordinator.start({
      runId: request.runId?.trim() || `run-${crypto.randomUUID()}`,
      ...(request.sessionId?.trim() ? { sessionId: request.sessionId.trim() } : {}),
      ...(request.harness?.trim() ? { harness: request.harness.trim() } : {}),
      ...(request.objectiveId?.trim() ? { objectiveId: request.objectiveId.trim() } : {}),
      ...(mcp ? { mcp } : {}),
      provider,
      ...(request.sourceRef ? { sourceRef: request.sourceRef } : {}),
      instruction: request.instruction,
      ...(request.policy?.trim() ? { policy: request.policy.trim() } : {}),
      context: request.context,
      budget: request.budget,
    });
  }
}
