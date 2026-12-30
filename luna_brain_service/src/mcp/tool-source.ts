import type { AgentTool, AgentToolSource } from "../tools/types.js";
import { agentToolResultIsError, agentToolResultText } from "../tools/result.js";
import type { McpConnectionClient } from "./computer-client.js";

export interface McpToolSourceHooks {
  beforeCall?: (toolName: string) => void | Promise<void>;
  afterCall?: (toolName: string, result: unknown) => void | Promise<void>;
}

export class McpToolSource implements AgentToolSource {
  constructor(
    private readonly client: McpConnectionClient,
    private readonly allow?: ReadonlySet<string>,
    private readonly hooks?: McpToolSourceHooks,
  ) {}

  async listTools(): Promise<AgentTool[]> {
    const descriptors = await this.client.listTools();
    return descriptors
      .filter((tool) => !this.allow || this.allow.has(tool.name))
      .map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
        execute: async (args, execution) => {
          if (execution.signal.aborted) throw execution.signal.reason;
          await this.hooks?.beforeCall?.(tool.name);
          if (execution.signal.aborted) throw execution.signal.reason;
          const result = await this.client.callTool(tool.name, args);
          await this.hooks?.afterCall?.(tool.name, result);
          if (agentToolResultIsError(result)) throw new Error(agentToolResultText(result));
          return result;
        },
      }));
  }
}
