export type ContextEntryKind = "guidance" | "skill" | "mcp" | "tool";

export interface ContextEntryMeta {
  kind?: ContextEntryKind;
  filePath?: string;
  server?: string;
  tool?: string;
  callId?: string;
}

const CONTEXT_ENTRY_META_SEPARATOR = "|bbmeta=";

function compactContextEntryMeta(
  meta: ContextEntryMeta,
): ContextEntryMeta | undefined {
  const compact: ContextEntryMeta = {};
  if (meta.kind !== undefined) compact.kind = meta.kind;
  if (meta.filePath !== undefined) compact.filePath = meta.filePath;
  if (meta.server !== undefined) compact.server = meta.server;
  if (meta.tool !== undefined) compact.tool = meta.tool;
  if (meta.callId !== undefined) compact.callId = meta.callId;
  return Object.keys(compact).length > 0 ? compact : undefined;
}

export function encodeContextEntryId(
  id: string,
  meta: ContextEntryMeta,
): string {
  const compact = compactContextEntryMeta(meta);
  if (compact === undefined) return id;
  return `${id}${CONTEXT_ENTRY_META_SEPARATOR}${encodeURIComponent(JSON.stringify(compact))}`;
}

export function decodeContextEntryId(id: string): {
  id: string;
  meta: ContextEntryMeta | undefined;
} {
  const separatorIndex = id.lastIndexOf(CONTEXT_ENTRY_META_SEPARATOR);
  if (separatorIndex < 0) return { id, meta: undefined };
  const baseId = id.slice(0, separatorIndex);
  const encoded = id.slice(
    separatorIndex + CONTEXT_ENTRY_META_SEPARATOR.length,
  );
  try {
    const parsed: unknown = JSON.parse(decodeURIComponent(encoded));
    if (
      parsed === null ||
      typeof parsed !== "object" ||
      Array.isArray(parsed)
    ) {
      return { id, meta: undefined };
    }
    const record = parsed as Record<string, unknown>;
    const meta: ContextEntryMeta = {};
    const kind = record["kind"];
    if (
      kind === "guidance" ||
      kind === "skill" ||
      kind === "mcp" ||
      kind === "tool"
    ) {
      meta.kind = kind;
    }
    for (const key of ["filePath", "server", "tool", "callId"] as const) {
      const value = record[key];
      if (typeof value === "string" && value.length > 0) meta[key] = value;
    }
    return Object.keys(meta).length > 0
      ? { id: baseId, meta }
      : { id, meta: undefined };
  } catch {
    return { id, meta: undefined };
  }
}
