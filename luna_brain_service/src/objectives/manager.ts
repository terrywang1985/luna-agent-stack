import type {
  AgentRunBudget,
  AgentRunRecord,
  ExternalContextRef,
} from "../agentrun/types.js";
import type { AgentRunStarter } from "../agentrun/launcher.js";
import { enrichContextWithMemory } from "../memory/context.js";
import type { MemoryProvider } from "../memory/types.js";
import { ObjectiveService } from "./service.js";
import { ObjectiveStore } from "./store.js";
import type {
  ObjectiveCheckpointRecord,
  ObjectiveOwnership,
  ObjectiveRecord,
  ObjectiveStatus,
  ObjectiveTaskRecord,
  ObjectiveTaskStatus,
} from "./types.js";

function nowIso(): string {
  return new Date().toISOString();
}

export interface CreateObjectiveInput {
  ownership: ObjectiveOwnership;
  title: string;
  description?: string;
  priority?: string;
  externalRef?: ExternalContextRef;
  defaultMcpConnectionId?: string;
}

export interface StartObjectiveRunInput {
  runId?: string;
  sessionId?: string;
  harness?: string;
  mcp?: {
    connectionId: string;
    allowedTools: string[];
  };
  provider: {
    connectionId: string;
    model?: string;
  };
  instruction: string;
  policy?: string;
  budget: AgentRunBudget;
}

export class ObjectiveManager {
  constructor(
    private readonly store: ObjectiveStore,
    private readonly service: ObjectiveService,
    private readonly runs: AgentRunStarter,
    private readonly memory?: MemoryProvider,
  ) {}

  create(input: CreateObjectiveInput): ObjectiveRecord {
    const title = input.title.trim();
    if (!title) throw new Error("Objective title is required");
    const createdAt = nowIso();
    const record: ObjectiveRecord = {
      id: `objective-${crypto.randomUUID()}`,
      ownership: input.ownership,
      title,
      ...(input.description?.trim() ? { description: input.description.trim() } : {}),
      status: "active",
      ...(input.priority?.trim() ? { priority: input.priority.trim() } : {}),
      ...(input.externalRef ? { externalRef: input.externalRef } : {}),
      ...(input.defaultMcpConnectionId?.trim()
        ? { defaultMcpConnectionId: input.defaultMcpConnectionId.trim() }
        : {}),
      createdAt,
      updatedAt: createdAt,
    };
    this.store.createObjective(record);
    return record;
  }

  get(id: string): ObjectiveRecord | undefined {
    return this.store.getObjective(id);
  }

  list(limit = 100, status?: ObjectiveStatus): ObjectiveRecord[] {
    return this.store.listObjectives(limit, status);
  }

  update(
    id: string,
    patch: {
      title?: string;
      description?: string;
      status?: ObjectiveStatus;
      priority?: string;
      defaultMcpConnectionId?: string;
    },
  ): ObjectiveRecord {
    return this.store.updateObjective(id, patch);
  }

  createTask(
    objectiveId: string,
    input: { title: string; status?: ObjectiveTaskStatus },
  ): ObjectiveTaskRecord {
    const title = input.title.trim();
    if (!title) throw new Error("Objective task title is required");
    const createdAt = nowIso();
    const record: ObjectiveTaskRecord = {
      id: `objective-task-${crypto.randomUUID()}`,
      objectiveId,
      title,
      status: input.status ?? "pending",
      createdAt,
      updatedAt: createdAt,
    };
    this.store.createBrainTask(record);
    return record;
  }

  listTasks(objectiveId: string): ObjectiveTaskRecord[] {
    return this.store.listBrainTasks(objectiveId);
  }

  updateTask(
    taskId: string,
    patch: { title?: string; status?: ObjectiveTaskStatus; result?: string },
  ): ObjectiveTaskRecord {
    return this.store.updateBrainTask(taskId, patch);
  }

  checkpoint(
    objectiveId: string,
    input: {
      summary: string;
      decisions?: string[];
      completed?: string[];
      nextSteps?: string[];
    },
  ): ObjectiveCheckpointRecord {
    const summary = input.summary.trim();
    if (!summary) throw new Error("Objective checkpoint summary is required");
    const record: ObjectiveCheckpointRecord = {
      id: `objective-checkpoint-${crypto.randomUUID()}`,
      objectiveId,
      summary,
      decisions: input.decisions ?? [],
      completed: input.completed ?? [],
      nextSteps: input.nextSteps ?? [],
      createdAt: nowIso(),
    };
    this.store.createBrainCheckpoint(record);
    return record;
  }

  latestCheckpoint(objectiveId: string): ObjectiveCheckpointRecord | undefined {
    return this.store.latestBrainCheckpoint(objectiveId);
  }

  loadContext(objectiveId: string) {
    return this.service.loadRunContext(objectiveId);
  }

  async startRun(objectiveId: string, input: StartObjectiveRunInput): Promise<AgentRunRecord> {
    const objective = this.store.getObjective(objectiveId);
    if (!objective) throw new Error(`Unknown Objective: ${objectiveId}`);
    let context = await this.service.loadRunContext(objectiveId);
    if (this.memory) {
      const subjects = [
        ...(objective.ownership === "brain"
          ? [{ scope: "objective" as const, ownerId: objective.id }]
          : []),
        ...(input.sessionId?.trim()
          ? [{ scope: "session" as const, ownerId: input.sessionId.trim() }]
          : []),
      ];
      if (subjects.length) {
        context = await enrichContextWithMemory(context, this.memory, {
          query: input.instruction,
          subjects,
          limit: 8,
        });
      }
    }
    const mcpConnectionId = input.mcp?.connectionId ?? objective.defaultMcpConnectionId;
    const mcp = mcpConnectionId
      ? {
          connectionId: mcpConnectionId,
          allowedTools: input.mcp?.allowedTools ?? [],
        }
      : undefined;
    if (mcp && !mcp.allowedTools.length) {
      throw new Error("Objective AgentRun using MCP requires an explicit allowedTools list");
    }
    return this.runs.start({
      runId: input.runId?.trim() || `run-${crypto.randomUUID()}`,
      ...(input.sessionId?.trim() ? { sessionId: input.sessionId.trim() } : {}),
      ...(input.harness?.trim() ? { harness: input.harness.trim() } : {}),
      objectiveId,
      ...(mcp ? { mcp } : {}),
      provider: input.provider,
      ...(objective.externalRef ? { sourceRef: objective.externalRef } : {}),
      instruction: input.instruction,
      ...(input.policy?.trim() ? { policy: input.policy.trim() } : {}),
      context,
      budget: input.budget,
    });
  }
}
