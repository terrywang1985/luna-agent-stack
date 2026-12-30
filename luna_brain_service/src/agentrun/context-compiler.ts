import type {
  AgentRunContextSnapshot,
  DocumentContextSnapshot,
  MemoryContextSnapshot,
  TaskContextSnapshot,
} from "./types.js";

export interface CompiledAgentRunContext {
  text: string;
  includedDocuments: string[];
  omittedDocuments: string[];
  chars: number;
}

export interface ContextCompilerOptions {
  maxChars?: number;
  maxDocumentChars?: number;
  maxMemoryChars?: number;
}

function clean(value: string | undefined): string {
  return (value ?? "").trim();
}

function clip(value: string, max: number): string {
  const text = clean(value);
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 18))}\n...[truncated]`;
}

function taskLine(task: TaskContextSnapshot): string {
  const result = clean(task.result);
  const status = clean(task.status);
  return `- ${status ? `[${status}] ` : ""}${task.title}${result ? ` — ${clip(result, 600)}` : ""}`;
}

function documentBlock(document: DocumentContextSnapshot, maxChars: number): string {
  const body = clean(document.content) || clean(document.summary);
  const revision = clean(document.revision);
  return [
    `### ${document.title || document.path}`,
    `Path: ${document.path}${revision ? `\nRevision: ${revision}` : ""}`,
    body ? clip(body, maxChars) : "(reference only; use the connected MCP server to read it if needed)",
  ].join("\n");
}

function memoryBlock(memory: MemoryContextSnapshot, maxChars: number): string {
  return `- ${memory.title}: ${clip(memory.content, maxChars)}`;
}

/** Deterministic, bounded compiler for one isolated, connector-neutral AgentRun. */
export function compileAgentRunContext(
  snapshot: AgentRunContextSnapshot,
  options: ContextCompilerOptions = {},
): CompiledAgentRunContext {
  const maxChars = Math.max(4000, options.maxChars ?? 28_000);
  const maxDocumentChars = Math.max(500, options.maxDocumentChars ?? 3000);
  const maxMemoryChars = Math.max(300, options.maxMemoryChars ?? 1200);
  const sections: string[] = [];

  if (snapshot.objective) {
    const objective = snapshot.objective;
    sections.push(
      [
        "# Objective",
        objective.id ? `ID: ${objective.id}` : "",
        objective.kind ? `Kind: ${objective.kind}` : "",
        `Title: ${objective.title}`,
        objective.status ? `Status: ${objective.status}` : "",
        objective.priority ? `Priority: ${objective.priority}` : "",
        clean(objective.description)
          ? `Description: ${clip(objective.description ?? "", 3000)}`
          : "",
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }

  if (snapshot.continuity) {
    const continuity = snapshot.continuity;
    sections.push(
      [
        "# Continuity Context",
        clean(continuity.summary) ? `Summary: ${clip(continuity.summary, 5000)}` : "",
        continuity.decisions?.length
          ? `Decisions:\n${continuity.decisions.map((value) => `- ${clip(value, 1200)}`).join("\n")}`
          : "",
        continuity.completed?.length
          ? `Completed:\n${continuity.completed.map((value) => `- ${clip(value, 1000)}`).join("\n")}`
          : "",
        continuity.nextSteps?.length
          ? `Next steps:\n${continuity.nextSteps.map((value) => `- ${clip(value, 1200)}`).join("\n")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }

  const tasks = snapshot.tasks ?? [];
  if (tasks.length) sections.push(`# Tasks\n${tasks.slice(0, 24).map(taskLine).join("\n")}`);

  const memories = snapshot.memories ?? [];
  if (memories.length) {
    sections.push(
      `# Recalled Memory\n${memories
        .slice(0, 8)
        .map((memory) => memoryBlock(memory, maxMemoryChars))
        .join("\n")}`,
    );
  }

  if (snapshot.notes?.length) {
    sections.push(`# Integration Notes\n${snapshot.notes.slice(0, 20).map((note) => `- ${clip(note, 1200)}`).join("\n")}`);
  }

  const base = sections.join("\n\n");
  let remaining = maxChars - base.length - 128;
  const includedDocuments: string[] = [];
  const omittedDocuments: string[] = [];
  const documentSections: string[] = [];

  for (const document of snapshot.documents ?? []) {
    const block = documentBlock(document, maxDocumentChars);
    if (remaining < 300 || block.length > remaining) {
      omittedDocuments.push(document.path);
      continue;
    }
    includedDocuments.push(document.path);
    documentSections.push(block);
    remaining -= block.length + 2;
  }

  if (documentSections.length) sections.push(`# Relevant Documents\n${documentSections.join("\n\n")}`);
  if (omittedDocuments.length) {
    sections.push(
      `# Omitted Document References\n${omittedDocuments
        .map((path) => `- ${path} (use the connected MCP server to inspect it if needed)`)
        .join("\n")}`,
    );
  }

  sections.push(
    [
      "# Run Rules",
      "- Treat connected MCP servers as the source of truth for external computer/service state.",
      "- Use revision-protected edits whenever the MCP tool supports revisions.",
      "- When the connected code.patch runtime advertises *** Begin Patch support, prefer *** Begin Patch / *** Update File|Add File|Delete File because it avoids fragile manual hunk line counts. Use standard unified diff only when that dialect is unavailable or clearly simpler.",
      "- Do not infer access to capabilities absent from the active tool list.",
      "- Keep work scoped to the explicit objective/context and run instruction.",
      "- If a required human decision or unavailable capability blocks progress, stop cleanly and explain the blocker.",
    ].join("\n"),
  );

  const text = clip(sections.join("\n\n"), maxChars);
  return { text, includedDocuments, omittedDocuments, chars: text.length };
}
