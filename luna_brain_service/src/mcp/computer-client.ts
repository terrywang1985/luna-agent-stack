import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";

export interface McpConnectionOptions {
  endpoint: string;
  accessToken?: string;
  authProvider?: OAuthClientProvider;
  clientName?: string;
  clientVersion?: string;
}

export interface McpToolDescriptor {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, unknown>;
}

/**
 * Harness-neutral client for one authorized MCP connection. The target may be a
 * computer, SaaS service, local runtime or any other MCP server. Authorization
 * is opaque to this module and can be unauthenticated, bearer-based or the
 * official SDK OAuth provider (including refresh/discovery/PKCE behavior).
 */
export class McpConnectionClient {
  private constructor(
    private readonly client: Client,
    private readonly transport: Transport,
  ) {}

  static async connectHttp(options: McpConnectionOptions): Promise<McpConnectionClient> {
    const credential = options.accessToken?.trim();
    if (credential && options.authProvider) {
      throw new Error("MCP connection cannot use accessToken and authProvider simultaneously");
    }

    const client = new Client(
      {
        name: options.clientName ?? "luna-brain-service",
        version: options.clientVersion ?? "0.1.0",
      },
      { capabilities: {} },
    );
    const transport = new StreamableHTTPClientTransport(new URL(options.endpoint), {
      ...(credential
        ? { requestInit: { headers: { Authorization: `Bearer ${credential}` } } }
        : {}),
      ...(options.authProvider ? { authProvider: options.authProvider } : {}),
    });
    // SDK 1.30.0's StreamableHTTPClientTransport declaration and Transport
    // differ under TypeScript exactOptionalPropertyTypes for sessionId. Runtime
    // behavior is compatible; isolate that third-party declaration mismatch here.
    const compatibleTransport = transport as unknown as Transport;
    await client.connect(compatibleTransport);
    return new McpConnectionClient(client, compatibleTransport);
  }

  /** Test/internal constructor for an already-connected transport. */
  static async connectTransport(transport: Transport): Promise<McpConnectionClient> {
    const client = new Client(
      { name: "luna-brain-service-test", version: "0.1.0" },
      { capabilities: {} },
    );
    await client.connect(transport);
    return new McpConnectionClient(client, transport);
  }

  async listTools(): Promise<McpToolDescriptor[]> {
    const result = await this.client.listTools();
    return result.tools.map((tool) => ({
      name: tool.name,
      description: tool.description ?? "",
      inputSchema: tool.inputSchema as Record<string, unknown>,
      ...(tool.annotations
        ? { annotations: tool.annotations as Record<string, unknown> }
        : {}),
    }));
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    return this.client.callTool({ name, arguments: args });
  }

  async readResource(uri: string): Promise<unknown> {
    const target = uri.trim();
    if (!target) throw new Error("MCP resource URI is required");
    return this.client.readResource({ uri: target });
  }

  async close(): Promise<void> {
    await this.client.close();
  }
}

/** Deprecated compatibility aliases for B2 dogfood code. */
export type McpComputerConnection = McpConnectionOptions;
export const McpComputerClient = McpConnectionClient;
