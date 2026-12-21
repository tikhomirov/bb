import type { JsonValue } from "@get-bb/plugin-sdk";

type ComposerSubmissionDataOwner = string | symbol;

export interface ComposerSubmissionData {
  pluginId: string;
  data: JsonValue;
}

interface ComposerSubmissionDataEntry extends ComposerSubmissionData {
  order: number;
}

const entriesByStorageKey = new Map<
  string,
  Map<ComposerSubmissionDataOwner, ComposerSubmissionDataEntry>
>();

export function setComposerSubmissionData(
  storageKey: string | null,
  pluginId: string,
  data: JsonValue | null,
  owner: ComposerSubmissionDataOwner,
  order: number,
): void {
  if (storageKey === null) return;
  const entries = entriesByStorageKey.get(storageKey);
  if (data === null) {
    if (entries === undefined) return;
    entries.delete(owner);
    if (entries.size === 0) entriesByStorageKey.delete(storageKey);
    return;
  }
  const nextEntries =
    entries ??
    new Map<ComposerSubmissionDataOwner, ComposerSubmissionDataEntry>();
  if (entries === undefined) entriesByStorageKey.set(storageKey, nextEntries);
  nextEntries.set(owner, { pluginId, data, order });
}

export function getComposerSubmissionData(
  storageKey: string | null,
): ComposerSubmissionData | undefined {
  if (storageKey === null) return undefined;
  const entries = entriesByStorageKey.get(storageKey);
  if (entries === undefined || entries.size === 0) return undefined;
  let latest: ComposerSubmissionDataEntry | null = null;
  for (const entry of entries.values()) {
    if (latest === null || entry.order >= latest.order) latest = entry;
  }
  return latest === null
    ? undefined
    : { pluginId: latest.pluginId, data: latest.data };
}
