import type { AgentRunContextSnapshot } from "../agentrun/types.js";
import { ObjectiveStore } from "./store.js";
import type {
  ExternalObjectiveContext,
  ObjectiveConnector,
  ObjectiveRecord,
} from "./types.js";

export class ObjectiveConnectorRegistry {
  private readonly connectors = new Map<string, ObjectiveConnector>();

  register(connector: ObjectiveConnector): void {
    const key = connector.connector.trim();
    if (!key) throw new Error("Objective connector name is required");
    if (this.connectors.has(key)) throw new Error(`Objective connector already registered: ${key}`);
    this.connectors.set(key, connector);
  }

  get(name: string): ObjectiveConnector | undefined {
    return this.connectors.get(name);
  }
}

export class ObjectiveService {
  constructor(
    private readonly store: ObjectiveStore,
    private readonly connectors: ObjectiveConnectorRegistry,
  ) {}

  async loadRunContext(objectiveId: string): Promise<AgentRunContextSnapshot> {
    const objective = this.requireObjective(objectiveId);
    if (objective.ownership === "brain") return this.loadBrainOwnedContext(objective);

    const ref = objective.externalRef;
    if (!ref) throw new Error("External Objective is missing externalRef");
    const connector = this.connectors.get(ref.connector);
    if (!connector) throw new Error(`Objective connector is not registered: ${ref.connector}`);
    const external = await connector.loadContext(objective);
    this.refreshExternalDisplayCache(objective, external);
    return external.context;
  }

  async writeBackRunResult(
    objectiveId: string,
    result: { summary: string; runId: string },
  ): Promise<void> {
    const objective = this.requireObjective(objectiveId);
    if (objective.ownership === "brain") {
      this.store.createBrainCheckpoint({
        id: `checkpoint-${crypto.randomUUID()}`,
        objectiveId,
        summary: result.summary,
        decisions: [],
        completed: [],
        nextSteps: [],
        createdAt: new Date().toISOString(),
      });
      return;
    }

    const ref = objective.externalRef;
    if (!ref) throw new Error("External Objective is missing externalRef");
    const connector = this.connectors.get(ref.connector);
    if (!connector?.writeBackRunResult) return;
    await connector.writeBackRunResult(objective, result);
  }

  private loadBrainOwnedContext(objective: ObjectiveRecord): AgentRunContextSnapshot {
    const checkpoint = this.store.latestBrainCheckpoint(objective.id);
    const tasks = this.store.listBrainTasks(objective.id);
    return {
      objective: {
        id: objective.id,
        kind: "brain-goal",
        title: objective.title,
        ...(objective.description ? { description: objective.description } : {}),
        status: objective.status,
        ...(objective.priority ? { priority: objective.priority } : {}),
      },
      ...(checkpoint
        ? {
            continuity: {
              summary: checkpoint.summary,
              decisions: checkpoint.decisions,
              completed: checkpoint.completed,
              nextSteps: checkpoint.nextSteps,
            },
          }
        : {}),
      ...(tasks.length
        ? {
            tasks: tasks.map((task) => ({
              id: task.id,
              title: task.title,
              status: task.status,
              ...(task.result ? { result: task.result } : {}),
            })),
          }
        : {}),
    };
  }

  private refreshExternalDisplayCache(
    objective: ObjectiveRecord,
    external: ExternalObjectiveContext,
  ): void {
    if (!external.display) return;
    this.store.updateObjective(objective.id, {
      ...(external.display.title !== undefined ? { title: external.display.title } : {}),
      ...(external.display.description !== undefined
        ? { description: external.display.description }
        : {}),
      ...(external.display.status !== undefined ? { status: external.display.status } : {}),
      ...(external.display.priority !== undefined ? { priority: external.display.priority } : {}),
      externalCacheUpdatedAt: new Date().toISOString(),
    });
  }

  private requireObjective(id: string): ObjectiveRecord {
    const objective = this.store.getObjective(id);
    if (!objective) throw new Error(`Unknown Objective: ${id}`);
    return objective;
  }
}
