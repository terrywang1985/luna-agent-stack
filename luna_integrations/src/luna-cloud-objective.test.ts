import assert from "node:assert/strict";
import test from "node:test";
import { createObjectiveConnector, type ObjectiveConnectorHost } from "./luna-cloud-objective.js";

function structured(value: Record<string, unknown>) {
  return {
    content: [{ type: "text", text: JSON.stringify(value) }],
    structuredContent: value,
  };
}

test("Luna Cloud connector maps public cloud.control Goal state into generic Brain context", async () => {
  const calls: Array<{ service: string; operation: string; args: Record<string, unknown> }> = [];
  const host: ObjectiveConnectorHost = {
    async callMcpTool(connectionId, toolName, rawArgs) {
      assert.equal(connectionId, "mcp-luna-1");
      assert.equal(toolName, "cloud.control");
      const service = String(rawArgs.service);
      const operation = String(rawArgs.operation);
      const args = rawArgs.arguments as Record<string, unknown>;
      calls.push({ service, operation, args });

      if (service === "workspace" && operation === "get") {
        return structured({
          goal: {
            ID: "goal-1",
            Title: "Ship Brain",
            Description: "Independent Brain + Luna Goal",
            Status: "active",
            Priority: "high",
          },
          tasks: [
            { ID: "task-1", Title: "Connection layer", Status: "completed", Result: "done" },
            { ID: "task-2", Title: "Connector", Status: "active" },
          ],
        });
      }
      if (service === "workspace" && operation === "resume_context") {
        return structured({
          context: {
            GoalID: "goal-1",
            Summary: "Connection layer is complete",
            Decisions: ["Keep products decoupled"],
            Completed: ["Encrypted connections"],
            NextSteps: ["Dogfood Luna Goal connector"],
          },
          documents: [
            {
              path: "docs/design.md",
              title: "Design",
              summary: "Architecture",
              sha256: "abc",
              content_excerpt: "Products communicate through MCP.",
            },
          ],
        });
      }
      if (service === "memory" && operation === "recall") {
        return structured({
          memories: [{ Title: "Harness", Content: "DSH stays replaceable." }],
        });
      }
      if (service === "workspace" && operation === "checkpoint") {
        return structured({ checkpoint_id: "wcp-1" });
      }
      throw new Error(`unexpected operation: ${service}.${operation}`);
    },
  };

  const connector = createObjectiveConnector(host);
  const objective = {
    id: "objective-1",
    ownership: "external" as const,
    title: "Cached title",
    status: "active",
    externalRef: { connector: "luna-cloud", kind: "goal", id: "goal-1" },
    defaultMcpConnectionId: "mcp-luna-1",
  };

  const loaded = await connector.loadContext(objective);
  assert.equal(loaded.display.title, "Ship Brain");
  assert.equal(loaded.context.objective.id, "goal-1");
  assert.equal(loaded.context.tasks.length, 2);
  assert.equal(loaded.context.documents[0]?.revision, "abc");
  assert.equal(loaded.context.memories[0]?.title, "Harness");
  assert.deepEqual(
    calls.map((call) => `${call.service}.${call.operation}`),
    ["workspace.get", "workspace.resume_context", "memory.recall"],
  );

  await connector.writeBackRunResult(objective, {
    summary: "Connector works",
    runId: "run-9",
  });
  assert.deepEqual(
    calls.slice(-2).map((call) => `${call.service}.${call.operation}`),
    ["workspace.resume_context", "workspace.checkpoint"],
  );
  const checkpoint = calls.at(-1);
  assert.equal(`${checkpoint?.service}.${checkpoint?.operation}`, "workspace.checkpoint");
  assert.equal(checkpoint?.args.goal_id, "goal-1");
  assert.match(String(checkpoint?.args.summary), /run-9/);
  assert.deepEqual(checkpoint?.args.decisions, ["Keep products decoupled"]);
  assert.equal(checkpoint?.args.next_step, "Dogfood Luna Goal connector");
  assert.deepEqual(
    (checkpoint?.args.state as Record<string, unknown>)?.previous_completed,
    ["Encrypted connections"],
  );
});

test("Luna Cloud connector refuses brain-owned or unrelated external Objectives", async () => {
  const connector = createObjectiveConnector({
    async callMcpTool() {
      throw new Error("should not call MCP");
    },
  });

  await assert.rejects(
    connector.loadContext({
      id: "brain-1",
      ownership: "brain",
      title: "Brain goal",
      status: "active",
    }),
    /external Objectives/,
  );

  await assert.rejects(
    connector.loadContext({
      id: "ext-1",
      ownership: "external",
      title: "Other",
      status: "active",
      externalRef: { connector: "github", kind: "issue", id: "1" },
      defaultMcpConnectionId: "mcp-1",
    }),
    /requires externalRef/,
  );
});
