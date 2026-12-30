interface ToolLikeResult {
  content?: Array<
    | { type: "text"; text: string }
    | { type: string; [key: string]: unknown }
  >;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
  [key: string]: unknown;
}

export function agentToolResultText(value: unknown): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return typeof value === "string" ? value : JSON.stringify(value);
  }
  const result = value as ToolLikeResult;
  if (result.structuredContent) return JSON.stringify(result.structuredContent);
  const text = (result.content ?? [])
    .filter(
      (item): item is { type: "text"; text: string } =>
        item.type === "text" && typeof (item as { text?: unknown }).text === "string",
    )
    .map((item) => item.text)
    .join("\n");
  if (text) return text;
  return JSON.stringify(result);
}

export function agentToolResultIsError(value: unknown): boolean {
  return Boolean(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      (value as ToolLikeResult).isError,
  );
}
