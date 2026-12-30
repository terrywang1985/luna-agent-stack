import type {
  OAuthClientInformationMixed,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import type { OAuthDiscoveryState } from "@modelcontextprotocol/sdk/client/auth.js";

export type ConnectionKind = "mcp" | "provider";
export type ConnectionStatus = "ready" | "authorizing" | "error" | "disabled";
export type McpAuthType = "none" | "bearer" | "oauth";
export type ProviderAuthType = "api_key" | "managed";

interface ConnectionBase {
  id: string;
  kind: ConnectionKind;
  name: string;
  status: ConnectionStatus;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

export interface McpConnectionRecord extends ConnectionBase {
  kind: "mcp";
  endpoint: string;
  authType: McpAuthType;
  scope?: string;
}

export interface ProviderConnectionRecord extends ConnectionBase {
  kind: "provider";
  provider: string;
  baseUrl: string;
  authType: ProviderAuthType;
  defaultModel: string;
}

export type ConnectionRecord = McpConnectionRecord | ProviderConnectionRecord;

export interface McpConnectionSecret {
  bearerToken?: string;
  oauth?: {
    tokens?: OAuthTokens;
    clientInformation?: OAuthClientInformationMixed;
    codeVerifier?: string;
    state?: string;
    discoveryState?: OAuthDiscoveryState;
  };
}

export interface ProviderConnectionSecret {
  apiKey?: string;
}

export interface CreateMcpConnectionInput {
  name: string;
  endpoint: string;
  authType: McpAuthType;
  scope?: string;
  bearerToken?: string;
  oauthClientInformation?: OAuthClientInformationMixed;
}

export interface CreateProviderConnectionInput {
  name: string;
  provider: string;
  baseUrl: string;
  authType: ProviderAuthType;
  defaultModel: string;
  apiKey?: string;
}

export interface OAuthStartResult {
  connection: McpConnectionRecord;
  authorizationUrl?: string;
  authorized: boolean;
}
