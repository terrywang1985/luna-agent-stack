export interface ObjectiveConnectorHost {
  callMcpTool(
    connectionId: string,
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<unknown>;
}

export interface ExternalRef {
  connector: string;
  kind: string;
  id: string;
}

export interface ObjectiveRecord {
  id: string;
  ownership: "brain" | "external";
  title: string;
  status: string;
  externalRef?: ExternalRef;
  defaultMcpConnectionId?: string;
}

type JsonObject = Record<string, unknown>;

function object(value: unknown, label: string): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} is not an object`);
  }
  return value as JsonObject;
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Prefer MCP structuredContent and fall back to JSON text for older servers. */
function unwrapMcpResult(raw: unknown): JsonObject {
  const result = object(raw, "MCP result");
  const structured = result.structuredContent;
  if (structured && typeof structured === "object" && !Array.isArray(structured)) {
    return structured as JsonObject;
  }
  for (const item of array(result.content)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const entry = item as JsonObject;
    if (entry.type !== "text" || typeof entry.text !== "string") continue;
    try {
      return object(JSON.parse(entry.text), "MCP text JSON");
    } catch {
      // Keep looking for a machine-readable text entry.
    }
  }
  return result;
}

async function cloudControl(
  host: ObjectiveConnectorHost,
  connectionId: string,
  service: string,
  operation: string,
  args: Record<string, unknown>,
): Promise<JsonObject> {
  return unwrapMcpResult(
    await host.callMcpTool(connectionId, "cloud.control", {
      service,
      operation,
      arguments: args,
    }),
  );
}

function requireLunaGoal(objective: ObjectiveRecord): {
  goalId: string;
  connectionId: string;
} {
  if (objective.ownership !== "external") {
    throw new Error("luna-cloud connector only supports external Objectives");
  }
  if (
    objective.externalRef?.connector !== "luna-cloud" ||
    objective.externalRef.kind !== "goal"
  ) {
    throw new Error(
      "luna-cloud connector requires externalRef {connector:luna-cloud, kind:goal}",
    );
  }
  const connectionId = objective.defaultMcpConnectionId?.trim();
  if (!connectionId) {
    throw new Error("Luna Goal Objective requires defaultMcpConnectionId");
  }
  return { goalId: objective.externalRef.id, connectionId };
}

function mapTasks(payload: JsonObject) {
  return array(payload.tasks).map((item) => {
    const task = object(item, "task");
    const result = text(task.Result);
    return {
      id: text(task.ID),
      title: text(task.Title),
      status: text(task.Status),
      ...(result ? { result } : {}),
    };
  });
}

function mapDocuments(payload: JsonObject) {
  return array(payload.documents).map((item) => {
    const document = object(item, "document");
    const path = text(document.path);
    const summary = text(document.summary);
    const content = text(document.content_excerpt);
    const revision = text(document.sha256);
    return {
      path,
      title: text(document.title) || path,
      ...(summary ? { summary } : {}),
      ...(content ? { content } : {}),
      ...(revision ? { revision } : {}),
    };
  });
}

function mapMemories(payload: JsonObject) {
  return array(payload.memories).map((item) => {
    const memory = object(item, "memory");
    return {
      title: text(memory.Title),
      content: text(memory.Content),
    };
  });
}

/**
 * First-party Glue for Luna Cloud Goals. This package depends only on the Brain
 * connector-host shape and Luna Cloud's public MCP cloud.control contract.
 */
export function createObjectiveConnector(host: ObjectiveConnectorHost) {
  return {
    connector: "luna-cloud",

    async loadContext(objective: ObjectiveRecord) {
      const { goalId, connectionId } = requireLunaGoal(objective);

      const goalPayload = await cloudControl(
        host,
        connectionId,
        "workspace",
        "get",
        { goal_id: goalId },
      );
      const resumePayload = await cloudControl(
        host,
        connectionId,
        "workspace",
        "resume_context",
        { goal_id: goalId },
      );

      const goal = object(goalPayload.goal, "workspace.get goal");
      const resume = object(resumePayload.context ?? {}, "resume_context context");

      // Semantic Memory is additive; checkpoint/task continuity remains usable
      // even if Memory is disabled or temporarily unavailable.
      let memoryPayload: JsonObject = { memories: [] };
      try {
        memoryPayload = await cloudControl(
          host,
          connectionId,
          "memory",
          "recall",
          {
            space: "goal",
            goal_id: goalId,
            query: text(goal.Title) || objective.title,
            limit: 6,
          },
        );
      } catch {
        memoryPayload = { memories: [] };
      }

      return {
        display: {
          title: text(goal.Title) || objective.title,
          ...(text(goal.Description) ? { description: text(goal.Description) } : {}),
          status: text(goal.Status) || objective.status,
          ...(text(goal.Priority) ? { priority: text(goal.Priority) } : {}),
        },
        context: {
          objective: {
            id: text(goal.ID) || goalId,
            kind: "luna-goal",
            title: text(goal.Title) || objective.title,
            ...(text(goal.Description)
              ? { description: text(goal.Description) }
              : {}),
            ...(text(goal.Status) ? { status: text(goal.Status) } : {}),
            ...(text(goal.Priority) ? { priority: text(goal.Priority) } : {}),
          },
          continuity: {
            summary: text(resume.Summary),
            decisions: array(resume.Decisions).map(text).filter(Boolean),
            completed: array(resume.Completed).map(text).filter(Boolean),
            nextSteps: array(resume.NextSteps).map(text).filter(Boolean),
          },
          tasks: mapTasks(goalPayload),
          documents: mapDocuments(resumePayload),
          memories: mapMemories(memoryPayload),
          notes: [
            "Source of truth is the connected Luna Cloud Goal. Use cloud.control over MCP for authoritative reads and writes.",
          ],
        },
      };
    },

    /**
     * Conservative default: write continuity only. Do not auto-complete a Goal
     * or mutate external Tasks merely because a Brain AgentRun returned text.
     */
    async writeBackRunResult(
      objective: ObjectiveRecord,
      result: { summary: string; runId: string },
    ) {
      const { goalId, connectionId } = requireLunaGoal(objective);
      let continuity: JsonObject = {};
      try {
        const payload = await cloudControl(
          host,
          connectionId,
          "workspace",
          "resume_context",
          { goal_id: goalId },
        );
        continuity = object(payload.context ?? {}, "resume_context context");
      } catch {
        // A successful AgentRun result is still worth recording if continuity
        // lookup is temporarily unavailable. The checkpoint remains additive.
        continuity = {};
      }
      await cloudControl(
        host,
        connectionId,
        "workspace",
        "checkpoint",
        {
          goal_id: goalId,
          summary: `Luna Brain AgentRun ${result.runId}: ${result.summary}`,
          decisions: array(continuity.Decisions).map(text).filter(Boolean),
          next_step: array(continuity.NextSteps).map(text).filter(Boolean).join("\n"),
          state: {
            source: "luna-brain",
            agent_run_id: result.runId,
            previous_completed: array(continuity.Completed).map(text).filter(Boolean),
          },
        },
      );
    },
  };
}
