export const PROVIDER_ITEM_ID_TOOL_ARG = "__bbProviderItemId";

export function providerItemIdFromToolArgs(
  args: Record<string, unknown> | null | undefined,
): string | undefined {
  const value = args?.[PROVIDER_ITEM_ID_TOOL_ARG];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

export function stripInternalToolArgs(
  args: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!args) return null;
  if (!(PROVIDER_ITEM_ID_TOOL_ARG in args)) return args;
  const filtered: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (key === PROVIDER_ITEM_ID_TOOL_ARG) continue;
    filtered[key] = value;
  }
  return filtered;
}
