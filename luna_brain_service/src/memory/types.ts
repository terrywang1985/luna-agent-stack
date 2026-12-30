import type { ExternalContextRef, MemoryContextSnapshot } from "../agentrun/types.js";

export type BrainMemoryScope = "user" | "objective" | "session";
export type BrainMemoryKind =
  | "preference"
  | "decision"
  | "fact"
  | "instruction"
  | "summary"
  | "open_loop";

export interface BrainMemorySubject {
  scope: BrainMemoryScope;
  ownerId: string;
}

export interface BrainMemoryRecord extends MemoryContextSnapshot {
  id: string;
  scope: BrainMemoryScope;
  ownerId: string;
  kind: BrainMemoryKind;
  importance: number;
  confidence: number;
  sourceRef?: ExternalContextRef;
  createdAt: string;
  updatedAt: string;
  lastAccessedAt?: string;
  accessCount: number;
}

export interface RememberBrainMemoryInput {
  scope: BrainMemoryScope;
  ownerId: string;
  kind: BrainMemoryKind;
  title: string;
  content: string;
  importance?: number;
  confidence?: number;
  sourceRef?: ExternalContextRef;
}

export interface MemoryRecallRequest {
  query: string;
  subjects: BrainMemorySubject[];
  limit?: number;
}

export interface RecalledMemory extends MemoryContextSnapshot {
  id?: string;
  source: string;
  score: number;
  scope?: BrainMemoryScope;
  ownerId?: string;
}

export interface MemoryProvider {
  readonly id: string;
  recall(request: MemoryRecallRequest): Promise<RecalledMemory[]>;
}

export interface WritableMemoryProvider extends MemoryProvider {
  remember(input: RememberBrainMemoryInput): Promise<BrainMemoryRecord>;
  forget(id: string): Promise<boolean>;
}

export interface SessionSummaryRecord {
  sessionId: string;
  summary: string;
  decisions: string[];
  openLoops: string[];
  updatedAt: string;
}
