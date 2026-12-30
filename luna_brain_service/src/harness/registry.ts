import type { HarnessFactory } from "./types.js";

export class HarnessRegistry {
  private readonly factories = new Map<string, HarnessFactory>();
  private defaultHarnessId = "";

  register(factory: HarnessFactory, options: { default?: boolean } = {}): this {
    const id = factory.id.trim();
    if (!id) throw new Error("Harness id is required");
    if (this.factories.has(id)) throw new Error(`Harness already registered: ${id}`);
    this.factories.set(id, factory);
    if (options.default || !this.defaultHarnessId) this.defaultHarnessId = id;
    return this;
  }

  get(id: string): HarnessFactory {
    const normalized = id.trim();
    const factory = this.factories.get(normalized);
    if (!factory) throw new Error(`Unknown harness: ${normalized || "(empty)"}`);
    return factory;
  }

  get defaultId(): string {
    if (!this.defaultHarnessId) throw new Error("No harness is registered");
    return this.defaultHarnessId;
  }

  list(): HarnessFactory[] {
    return [...this.factories.values()];
  }
}
