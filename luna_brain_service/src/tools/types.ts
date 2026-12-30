export interface AgentToolExecution {
  signal: AbortSignal;
}

export interface AgentTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  execute(args: Record<string, unknown>, execution: AgentToolExecution): Promise<unknown>;
}

export interface AgentToolSource {
  listTools(): Promise<AgentTool[]>;
}
