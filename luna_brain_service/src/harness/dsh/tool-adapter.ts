import type { Context } from "@deepseek-ai/cordis";
import type { ToolDefinition } from "@deepseek-ai/dsh-tools";
import type { JsonValue } from "@deepseek-ai/dsh-util-values";
import type { AgentTool } from "../../tools/types.js";
import { agentToolResultText } from "../../tools/result.js";

function asJsonValue(value: unknown): JsonValue {
  return JSON.parse(JSON.stringify(value)) as JsonValue;
}

function definitionFor(tool: AgentTool): ToolDefinition {
  return {
    name: tool.name,
    description: tool.description,
    parameters: tool.inputSchema,
    output: {
      schema: {},
      render: (_args, value) => [{ type: "text", text: agentToolResultText(value) }],
    },
    async execute(args, exec) {
      const result = await tool.execute((args ?? {}) as Record<string, unknown>, {
        signal: exec.signal,
      });
      return asJsonValue(result);
    },
  };
}

export function registerAgentTools(agentCtx: Context, tools: AgentTool[]): string[] {
  const registered: string[] = [];
  for (const tool of tools) {
    agentCtx.tools.register(definitionFor(tool));
    registered.push(tool.name);
  }
  return registered;
}
