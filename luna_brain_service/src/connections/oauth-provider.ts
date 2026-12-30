import type { OAuthClientProvider, OAuthDiscoveryState } from "@modelcontextprotocol/sdk/client/auth.js";
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import { ConnectionStore } from "./store.js";
import type { McpConnectionRecord, McpConnectionSecret } from "./types.js";

function oauthSecret(secret: McpConnectionSecret): NonNullable<McpConnectionSecret["oauth"]> {
  return secret.oauth ?? {};
}

/** Persistent SDK OAuth provider backed by encrypted ConnectionStore state. */
export class PersistentMcpOAuthProvider implements OAuthClientProvider {
  authorizationUrl?: URL;

  constructor(
    private readonly store: ConnectionStore,
    private readonly connection: McpConnectionRecord,
    private readonly callbackUrl: string,
  ) {}

  get redirectUrl(): string {
    return this.callbackUrl;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      redirect_uris: [this.callbackUrl],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      client_name: "Luna Brain",
      software_id: "luna-brain-service",
      software_version: "0.1.0",
      ...(this.connection.scope ? { scope: this.connection.scope } : {}),
    };
  }

  state(): string {
    const state = oauthSecret(this.store.getMcpSecret(this.connection.id)).state;
    if (!state) throw new Error("OAuth state is not initialized for this MCP connection");
    return state;
  }

  clientInformation(): OAuthClientInformationMixed | undefined {
    return oauthSecret(this.store.getMcpSecret(this.connection.id)).clientInformation;
  }

  saveClientInformation(clientInformation: OAuthClientInformationMixed): void {
    this.patchOAuth({ clientInformation });
  }

  tokens(): OAuthTokens | undefined {
    return oauthSecret(this.store.getMcpSecret(this.connection.id)).tokens;
  }

  saveTokens(tokens: OAuthTokens): void {
    this.patchOAuth({ tokens });
  }

  redirectToAuthorization(authorizationUrl: URL): void {
    this.authorizationUrl = authorizationUrl;
  }

  saveCodeVerifier(codeVerifier: string): void {
    this.patchOAuth({ codeVerifier });
  }

  codeVerifier(): string {
    const verifier = oauthSecret(this.store.getMcpSecret(this.connection.id)).codeVerifier;
    if (!verifier) throw new Error("OAuth PKCE verifier is missing for this MCP connection");
    return verifier;
  }

  saveDiscoveryState(discoveryState: OAuthDiscoveryState): void {
    this.patchOAuth({ discoveryState });
  }

  discoveryState(): OAuthDiscoveryState | undefined {
    return oauthSecret(this.store.getMcpSecret(this.connection.id)).discoveryState;
  }

  invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery"): void {
    const secret = this.store.getMcpSecret(this.connection.id);
    const current = { ...oauthSecret(secret) };
    if (scope === "all" || scope === "client") delete current.clientInformation;
    if (scope === "all" || scope === "tokens") delete current.tokens;
    if (scope === "all" || scope === "verifier") delete current.codeVerifier;
    if (scope === "all" || scope === "discovery") delete current.discoveryState;
    if (scope === "all") delete current.state;
    this.store.setMcpSecret(this.connection.id, { ...secret, oauth: current });
  }

  clearTransientState(): void {
    const secret = this.store.getMcpSecret(this.connection.id);
    const current = { ...oauthSecret(secret) };
    delete current.state;
    delete current.codeVerifier;
    this.store.setMcpSecret(this.connection.id, { ...secret, oauth: current });
  }

  private patchOAuth(patch: Partial<NonNullable<McpConnectionSecret["oauth"]>>): void {
    const secret = this.store.getMcpSecret(this.connection.id);
    this.store.setMcpSecret(this.connection.id, {
      ...secret,
      oauth: { ...oauthSecret(secret), ...patch },
    });
  }
}
