import assert from "node:assert/strict";
import test from "node:test";
import { compileAgentRunContext } from "./context-compiler.js";

test("Context Compiler is bounded and connector-neutral", () => {
  const compiled = compileAgentRunContext(
    {
      objective: {
        id: "goal-1",
        kind: "goal",
        title: "Ship AgentRun",
        description: "Implement the durable AgentRun path.",
        status: "active",
        priority: "high",
      },
      continuity: {
        summary: "Provider foundation is complete.",
        decisions: ["Brain and computer remain independent products."],
        completed: ["Provider BYOK"],
        nextSteps: ["Build generic AgentRun"],
      },
      tasks: [
        { id: "task-1", title: "B4", status: "active" },
        { id: "task-2", title: "Later trigger work", status: "pending", result: "deferred" },
      ],
      documents: [
        { path: "docs/a.md", title: "A", summary: "A short document.", revision: "abc" },
        { path: "docs/huge.md", title: "Huge", content: "x".repeat(20_000) },
      ],
      memories: [{ title: "Harness", content: "DSH stays behind BrainRuntime." }],
      notes: ["This snapshot could have come from Luna Cloud, Notion, or another connector."],
    },
    { maxChars: 7000, maxDocumentChars: 1200 },
  );

  assert.ok(compiled.text.includes("# Objective"));
  assert.ok(compiled.text.includes("Brain and computer remain independent products."));
  assert.ok(compiled.text.includes("# Recalled Memory"));
  assert.ok(compiled.text.includes("docs/a.md"));
  assert.ok(compiled.text.includes("connected MCP server"));
  assert.ok(compiled.chars <= 7000);
  assert.ok(!compiled.text.includes("tenant_id"));
  assert.ok(!compiled.text.includes("workspace_id"));
  assert.ok(!compiled.text.includes("goal_id"));
  assert.ok(!compiled.text.includes("luna_dt_"));
});
