import type { ObjectiveConnector } from "./types.js";
import type { ObjectiveConnectorRegistry } from "./service.js";

export interface ObjectiveConnectorHost {
  callMcpTool(
    connectionId: string,
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<unknown>;
}

export interface ObjectiveConnectorPluginModule {
  createObjectiveConnector(
    host: ObjectiveConnectorHost,
  ):
    | ObjectiveConnector
    | ObjectiveConnector[]
    | Promise<ObjectiveConnector | ObjectiveConnector[]>;
}

export type ObjectiveConnectorModuleImporter = (
  specifier: string,
) => Promise<Partial<ObjectiveConnectorPluginModule>>;

/**
 * Generic optional plugin loader. Brain core knows only the ObjectiveConnector
 * contract; Luna/GitHub/Jira-specific mapping can live in independent packages.
 */
export async function loadObjectiveConnectorPlugins(
  registry: ObjectiveConnectorRegistry,
  specifiers: readonly string[],
  host: ObjectiveConnectorHost,
  importer: ObjectiveConnectorModuleImporter = (specifier) => import(specifier),
): Promise<string[]> {
  const loaded: string[] = [];
  for (const specifier of specifiers) {
    const module = await importer(specifier);
    if (typeof module.createObjectiveConnector !== "function") {
      throw new Error(`Objective connector module does not export createObjectiveConnector(): ${specifier}`);
    }
    const value = await module.createObjectiveConnector(host);
    const connectors = Array.isArray(value) ? value : [value];
    if (!connectors.length) throw new Error(`Objective connector module returned no connectors: ${specifier}`);
    for (const connector of connectors) {
      registry.register(connector);
      loaded.push(connector.connector);
    }
  }
  return loaded;
}
