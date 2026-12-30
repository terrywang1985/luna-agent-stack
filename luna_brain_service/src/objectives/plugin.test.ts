import assert from "node:assert/strict";
import test from "node:test";
import { ObjectiveConnectorRegistry } from "./service.js";
import { loadObjectiveConnectorPlugins } from "./plugin.js";

test("Objective connector plugins are dynamically registered without core vendor coupling", async () => {
  const registry = new ObjectiveConnectorRegistry();
  const calls: Array<{ connectionId: string; toolName: string }> = [];
  const loaded = await loadObjectiveConnectorPlugins(
    registry,
    ["example-plugin"],
    {
      async callMcpTool(connectionId, toolName) {
        calls.push({ connectionId, toolName });
        return { ok: true };
      },
    },
    async (specifier) => {
      assert.equal(specifier, "example-plugin");
      return {
        createObjectiveConnector(host) {
          return {
            connector: "example-system",
            async loadContext(objective) {
              await host.callMcpTool(objective.defaultMcpConnectionId!, "objective.get", {});
              return {
                context: {
                  objective: {
                    id: objective.externalRef!.id,
                    kind: objective.externalRef!.kind,
                    title: "Plugin objective",
                  },
                },
              };
            },
          };
        },
      };
    },
  );

  assert.deepEqual(loaded, ["example-system"]);
  const connector = registry.get("example-system");
  assert.ok(connector);
  await connector!.loadContext({
    id: "objective-1",
    ownership: "external",
    title: "Cached title",
    status: "active",
    externalRef: { connector: "example-system", kind: "project", id: "P-1" },
    defaultMcpConnectionId: "mcp-1",
    createdAt: "2026-08-26T00:00:00.000Z",
    updatedAt: "2026-08-26T00:00:00.000Z",
  });
  assert.deepEqual(calls, [{ connectionId: "mcp-1", toolName: "objective.get" }]);
});
