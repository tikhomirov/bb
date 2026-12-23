import {
  toPositiveNumber,
  type ContextSnapshot,
  type ThreadUsageCost,
} from "@bb/domain";
import type { ThreadContextWindowUsage } from "@bb/server-contract";
import type { ThreadEventWithMeta } from "./build-event-projection.js";

interface ThreadContextWindowSignal {
  providerThreadId: string | null;
  snapshot: ContextSnapshot | undefined;
  estimated: boolean;
  modelContextWindow: number | null;
  usedTokens: number | null;
  cost: ThreadUsageCost | undefined;
}

function cacheHitRateFromTokenUsageEvent(
  eventWithMeta: ThreadEventWithMeta,
): number | null {
  const { event } = eventWithMeta;
  if (event.type !== "thread/tokenUsage/updated") {
    return null;
  }
  const last = event.tokenUsage.last;
  const read = last.cacheReadInputTokens ?? last.cachedInputTokens;
  const write =
    last.cacheWriteInputTokens ??
    (last.cacheReadInputTokens === undefined
      ? 0
      : Math.max(0, last.cachedInputTokens - read));
  const input = last.inputTokens;
  if (
    !Number.isFinite(read) ||
    !Number.isFinite(write) ||
    !Number.isFinite(input) ||
    read < 0 ||
    write < 0 ||
    input < 0
  ) {
    return null;
  }
  const total = input + read + write;
  if (total <= 0) return null;
  const rate = read / total;
  return Number.isFinite(rate) && rate >= 0 && rate <= 1 ? rate : null;
}

function extractCacheHitRate(
  tokenUsageEvents: readonly ThreadEventWithMeta[],
  providerThreadId: string | null | undefined,
): number | undefined {
  const ordered = getOrderedContextWindowEvents(tokenUsageEvents);
  for (let index = ordered.length - 1; index >= 0; index -= 1) {
    const entry = ordered[index];
    if (!entry || entry.event.type !== "thread/tokenUsage/updated") continue;
    if (
      providerThreadId !== undefined &&
      entry.event.providerThreadId !== providerThreadId
    ) {
      continue;
    }
    const rate = cacheHitRateFromTokenUsageEvent(entry);
    if (rate !== null) return rate;
  }
  return undefined;
}

function toNonNegativeNumber(value: number): number | null {
  if (!Number.isFinite(value) || value < 0) {
    return null;
  }
  return value;
}

function decodeContextWindowSignal(
  eventWithMeta: ThreadEventWithMeta,
): ThreadContextWindowSignal | null {
  const { event } = eventWithMeta;
  if (event.type !== "thread/contextWindowUsage/updated") {
    return null;
  }
  const { contextWindowUsage } = event;
  return {
    providerThreadId: event.providerThreadId,
    snapshot: contextWindowUsage.snapshot,
    usedTokens:
      contextWindowUsage.usedTokens === null
        ? null
        : toNonNegativeNumber(contextWindowUsage.usedTokens),
    modelContextWindow:
      contextWindowUsage.modelContextWindow === null
        ? null
        : (toPositiveNumber(contextWindowUsage.modelContextWindow) ?? null),
    estimated: contextWindowUsage.estimated,
    cost: contextWindowUsage.cost,
  };
}

function getOrderedContextWindowEvents(
  events: readonly ThreadEventWithMeta[],
): readonly ThreadEventWithMeta[] {
  for (let index = 1; index < events.length; index += 1) {
    if (events[index - 1].meta.seq > events[index].meta.seq) {
      return [...events].sort((left, right) => left.meta.seq - right.meta.seq);
    }
  }
  return events;
}

export function extractThreadContextWindowUsage(
  events: readonly ThreadEventWithMeta[],
  tokenUsageEvents: readonly ThreadEventWithMeta[] = [],
): ThreadContextWindowUsage | null {
  let snapshot: ContextSnapshot | undefined;
  let estimated: boolean | undefined;
  let modelContextWindow: number | undefined;
  let usedTokens: number | undefined;
  let usageIsUnknown = false;
  let retainedWindow: number | undefined;
  let windowResolved = false;
  let providerThreadId: string | null | undefined;
  let cost: ThreadUsageCost | undefined;
  const orderedEvents = getOrderedContextWindowEvents(events);

  for (let index = orderedEvents.length - 1; index >= 0; index -= 1) {
    const signal = decodeContextWindowSignal(orderedEvents[index]);
    if (!signal) continue;

    if (providerThreadId === undefined) {
      providerThreadId = signal.providerThreadId;
    }
    if (
      cost === undefined &&
      signal.cost !== undefined &&
      signal.providerThreadId === providerThreadId
    ) {
      cost = signal.cost;
    }
    if (!windowResolved) {
      if (
        signal.providerThreadId !== providerThreadId ||
        signal.usedTokens === null
      ) {
        windowResolved = true;
      } else if (signal.snapshot || !signal.estimated) {
        snapshot = signal.snapshot;
        if (
          snapshot &&
          signal.estimated &&
          snapshot.autoCompactAtTokens !== null
        ) {
          retainedWindow = snapshot.contextWindowTokens;
        }
        windowResolved = true;
      }
    }

    if (usedTokens === undefined && !usageIsUnknown) {
      if (signal.usedTokens === null) {
        usageIsUnknown = true;
        estimated = signal.estimated;
      } else {
        usedTokens = signal.usedTokens;
        estimated = signal.estimated;
      }
    }

    if (
      modelContextWindow === undefined &&
      signal.modelContextWindow !== null
    ) {
      modelContextWindow = signal.modelContextWindow;
    }

    if (
      (usedTokens !== undefined || usageIsUnknown) &&
      modelContextWindow !== undefined &&
      windowResolved
    ) {
      break;
    }
  }

  if (usedTokens === undefined || modelContextWindow === undefined) {
    return null;
  }

  modelContextWindow = retainedWindow ?? modelContextWindow;

  const cacheHitRate = extractCacheHitRate(tokenUsageEvents, providerThreadId);

  return {
    ...(snapshot?.contextWindowTokens === modelContextWindow
      ? { snapshot }
      : {}),
    estimated: estimated ?? false,
    modelContextWindow,
    usedTokens,
    ...(cacheHitRate === undefined ? {} : { cacheHitRate }),
    ...(cost === undefined ? {} : { cost }),
  };
}
