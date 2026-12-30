import type { AgentRunContextSnapshot } from "../agentrun/types.js";
import type { MemoryProvider, MemoryRecallRequest } from "./types.js";

function canonical(title: string, content: string): string {
  return `${title.trim()}\n${content.trim()}`.toLocaleLowerCase();
}

/** Adds recalled Brain memory without replacing connector-owned external memory. */
export async function enrichContextWithMemory(
  snapshot: AgentRunContextSnapshot,
  provider: MemoryProvider,
  request: MemoryRecallRequest,
): Promise<AgentRunContextSnapshot> {
  const recalled = await provider.recall(request);
  const memories = [...(snapshot.memories ?? [])];
  const seen = new Set(memories.map((memory) => canonical(memory.title, memory.content)));
  for (const memory of recalled) {
    const key = canonical(memory.title, memory.content);
    if (seen.has(key)) continue;
    seen.add(key);
    memories.push({ title: memory.title, content: memory.content });
  }
  return memories.length ? { ...snapshot, memories } : snapshot;
}
