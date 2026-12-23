import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import {
  encodeContextEntryId,
  type ContextCategory,
  type ContextEntryMeta,
  type ContextSnapshot,
  type ThreadUsageCost,
} from "@bb/domain";

const preferences = z.object({
  user: z.array(
    z.object({
      providerID: z.string(),
      modelID: z.string(),
      visibility: z.enum(["show", "hide"]),
    }),
  ),
});

const OPEN_CODE_MODEL_STATE = {
  name: "opencode.global.dat",
  key: "model",
} as const;

interface OpenCodeModelPreferences {
  hidden: Set<string>;
  shown: Set<string>;
}

function modelPreferencesFromRow(
  row: unknown,
): OpenCodeModelPreferences | null {
  if (typeof row !== "object" || row === null) {
    return null;
  }
  const value: unknown = Reflect.get(row, "value");
  if (typeof value !== "string") {
    return null;
  }
  try {
    const parsed = preferences.parse(JSON.parse(value));
    const hidden = new Set<string>();
    const shown = new Set<string>();
    for (const model of parsed.user) {
      const id = `${model.providerID}/${model.modelID}`;
      if (model.visibility === "hide") {
        hidden.add(id);
      } else {
        shown.add(id);
      }
    }
    return { hidden, shown };
  } catch {
    return null;
  }
}

function readModelPreferencesFromCopy(
  dbPath: string,
): OpenCodeModelPreferences | null {
  let tempDir: string | undefined;
  let database: DatabaseSync | undefined;
  try {
    tempDir = mkdtempSync(path.join(os.tmpdir(), "bb-opencode-models-"));
    const copyPath = path.join(tempDir, "opencode.sqlite");
    copyFileSync(dbPath, copyPath);
    const walPath = `${dbPath}-wal`;
    if (existsSync(walPath)) {
      copyFileSync(walPath, `${copyPath}-wal`);
    }
    database = new DatabaseSync(copyPath);
    database.exec("PRAGMA busy_timeout = 250");
    const row = database
      .prepare("SELECT value FROM state WHERE name = ? AND key = ?")
      .get(OPEN_CODE_MODEL_STATE.name, OPEN_CODE_MODEL_STATE.key);
    return modelPreferencesFromRow(row);
  } catch {
    return null;
  } finally {
    database?.close();
    if (tempDir !== undefined) {
      rmSync(tempDir, { recursive: true, force: true });
    }
  }
}

function readModelPreferencesFromDatabase(
  dbPath: string,
): OpenCodeModelPreferences | null {
  let database: DatabaseSync | undefined;
  try {
    database = new DatabaseSync(dbPath, { readOnly: true });
    database.exec("PRAGMA busy_timeout = 250");
    const row = database
      .prepare("SELECT value FROM state WHERE name = ? AND key = ?")
      .get(OPEN_CODE_MODEL_STATE.name, OPEN_CODE_MODEL_STATE.key);
    return modelPreferencesFromRow(row);
  } catch {
    // OpenCode Rune keeps its database open in exclusive locking mode, so fall
    // back to reading a consistent copy of the database and its WAL.
    return readModelPreferencesFromCopy(dbPath);
  } finally {
    database?.close();
  }
}

function openCodeRuneDatabases(env: NodeJS.ProcessEnv): string[] {
  const home = env.HOME || os.homedir();
  const dataHome = env.XDG_DATA_HOME || path.join(home, ".local", "share");
  let entries: string[];
  try {
    entries = readdirSync(dataHome);
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.startsWith("rune-opencode"))
    .map((entry) => path.join(dataHome, entry, "opencode.sqlite"))
    .filter((file) => {
      try {
        return statSync(file).isFile();
      } catch {
        return false;
      }
    });
}

export type OpenCodeModelFilter = (modelId: string) => boolean;

/**
 * Returns the filter matching the models enabled in OpenCode, or null when no
 * OpenCode state database is available.
 *
 * OpenCode Rune (opencode-rune) lists in its model picker only the models
 * explicitly marked `show` in its own database; models missing from that user
 * list are disabled. Older OpenCode Desktop builds stored the opposite: only
 * explicitly hidden models were disabled.
 */
export function openCodeModelFilter(
  env: NodeJS.ProcessEnv,
): OpenCodeModelFilter | null {
  const runeShown = new Set<string>();
  let runeFound = false;
  for (const dbPath of openCodeRuneDatabases(env)) {
    const preferences = readModelPreferencesFromDatabase(dbPath);
    if (preferences === null) {
      continue;
    }
    runeFound = true;
    for (const model of preferences.shown) {
      runeShown.add(model);
    }
  }
  if (runeFound) {
    return (modelId) => runeShown.has(modelId);
  }

  const home = env.HOME || os.homedir();
  const config =
    process.platform === "darwin"
      ? path.join(home, "Library", "Application Support")
      : process.platform === "win32"
        ? env.APPDATA
        : env.XDG_CONFIG_HOME || path.join(home, ".config");
  if (!config) {
    return null;
  }
  const legacy = readModelPreferencesFromDatabase(
    path.join(config, "ai.opencode.desktop", "drafts.sqlite"),
  );
  return legacy === null ? null : (modelId) => !legacy.hidden.has(modelId);
}

const tokens = z.number().int().nonnegative();
const openCodeSessionUsageSchema = z.object({
  data: z.object({
    cost: z.number().nonnegative().optional(),
    model: z.object({
      id: z.string().min(1),
      providerID: z.string().min(1),
    }),
    tokens: z.object({
      input: tokens,
      output: tokens,
      reasoning: tokens.optional(),
      cache: z.object({
        read: tokens,
        write: tokens,
      }),
    }),
  }),
});

const openCodeModelPriceSchema = z.object({
  input: z.number().nonnegative(),
  output: z.number().nonnegative(),
  cache: z.object({
    read: z.number().nonnegative(),
    write: z.number().nonnegative(),
  }),
});

const openCodeModelListSchema = z.object({
  data: z.array(
    z.object({
      id: z.string().min(1),
      providerID: z.string().min(1),
      cost: z.array(openCodeModelPriceSchema).optional(),
    }),
  ),
});

export interface OpenCodeSessionUsage {
  cost: number | null;
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
  model: { id: string; providerID: string };
}

export interface OpenCodeModelPrice {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export function openCodeSessionUsage(
  value: unknown,
): OpenCodeSessionUsage | undefined {
  const parsed = openCodeSessionUsageSchema.safeParse(value);
  if (!parsed.success) return undefined;
  const { cost, model, tokens: usage } = parsed.data.data;
  return {
    cost: cost ?? null,
    input: usage.input,
    output: usage.output,
    reasoning: usage.reasoning ?? 0,
    cacheRead: usage.cache.read,
    cacheWrite: usage.cache.write,
    model,
  };
}

export function openCodeModelPrices(
  value: unknown,
): ReadonlyMap<string, OpenCodeModelPrice> {
  const parsed = openCodeModelListSchema.safeParse(value);
  const prices = new Map<string, OpenCodeModelPrice>();
  if (!parsed.success) return prices;
  for (const entry of parsed.data.data) {
    const price = entry.cost?.[0];
    if (price === undefined) continue;
    prices.set(`${entry.providerID}/${entry.id}`, {
      input: price.input,
      output: price.output,
      cacheRead: price.cache.read,
      cacheWrite: price.cache.write,
    });
  }
  return prices;
}

export function openCodeCostEstimate(
  usage: OpenCodeSessionUsage,
  prices: ReadonlyMap<string, OpenCodeModelPrice> = new Map(),
): ThreadUsageCost | undefined {
  if (usage.cost !== null && usage.cost > 0) {
    return { amount: usage.cost, currency: "USD" };
  }
  const price = prices.get(`${usage.model.providerID}/${usage.model.id}`);
  if (price === undefined) return undefined;
  const amount =
    (usage.input * price.input +
      (usage.output + usage.reasoning) * price.output +
      usage.cacheRead * price.cacheRead +
      usage.cacheWrite * price.cacheWrite) /
    1_000_000;
  if (!Number.isFinite(amount) || amount < 0) return undefined;
  return { amount, currency: "USD", estimated: true };
}

const itemRef = z.object({
  kind: z.string().optional(),
  messageID: z.string().optional(),
  partID: z.string().optional(),
  toolName: z.string().optional(),
  source: z.string().optional(),
});
const report = z.object({
  data: z.object({
    sessionID: z.string(),
    estimatedTotal: tokens,
    window: z.object({
      limit: z.number().int().nonnegative(),
      compactionTrigger: z.number().int().nonnegative().nullish(),
      model: z.object({ providerID: z.string(), id: z.string() }),
    }),
    buckets: z.array(
      z.object({
        id: z.string().min(1),
        tokens,
        items: z.array(
          z.object({
            id: z.string(),
            label: z.string(),
            tokens,
            chars: tokens.optional(),
            ref: itemRef.optional(),
            inTok: tokens.optional(),
            outTok: tokens.optional(),
          }),
        ),
      }),
    ),
  }),
});

type ReportItem = z.infer<
  typeof report
>["data"]["buckets"][number]["items"][number];

function contextEntryMetaForItem(
  item: ReportItem,
  bucketId: string,
  skillDirectories: ReadonlyMap<string, string> | undefined,
): ContextEntryMeta | undefined {
  const ref = item.ref;
  const callId = ref?.kind === "part" ? ref.partID : undefined;
  if (ref?.kind === "instruction") {
    return { kind: "guidance" };
  }
  if (bucketId === "skills" || ref?.toolName === "skill") {
    const directory = callId ? skillDirectories?.get(callId) : undefined;
    return {
      kind: "skill",
      ...(callId ? { callId } : {}),
      ...(directory ? { filePath: path.join(directory, "SKILL.md") } : {}),
      ...(ref?.toolName ? { tool: ref.toolName } : {}),
    };
  }
  if ((item.label === "webfetch" || ref?.toolName === "webfetch") && callId) {
    return {
      kind: "mcp",
      server: "webfetch",
      tool: "webfetch",
      ...(callId ? { callId } : {}),
    };
  }
  const executeMatch = /^execute \((.+)\)$/.exec(item.label);
  if (executeMatch?.[1]) {
    const target = executeMatch[1];
    const dotIndex = target.indexOf(".");
    if (dotIndex > 0 && ref?.partID) {
      return {
        kind: "mcp",
        server: target.slice(0, dotIndex),
        tool: target.slice(dotIndex + 1),
        ...(callId ? { callId } : {}),
      };
    }
    return {
      kind: "tool",
      tool: target,
      ...(callId ? { callId } : {}),
    };
  }
  if (callId) {
    return {
      kind: "tool",
      tool: ref?.toolName ?? item.label,
      callId,
    };
  }
  return undefined;
}

export function openCodeContextSnapshot(
  value: unknown,
  sessionId: string,
  fallbackWindowTokens: number | null = null,
  skillDirectories?: ReadonlyMap<string, string>,
): ContextSnapshot | undefined {
  const parsed = report.safeParse(value);
  if (!parsed.success || parsed.data.data.sessionID !== sessionId) return;
  const { window, estimatedTotal, buckets } = parsed.data.data;
  const limit =
    window.limit > 0
      ? window.limit
      : fallbackWindowTokens !== null &&
          Number.isInteger(fallbackWindowTokens) &&
          fallbackWindowTokens > 0
        ? fallbackWindowTokens
        : null;
  if (limit === null) return;
  const categories: ContextCategory[] = buckets.map((bucket) => ({
    id: bucket.id,
    label: bucket.id.replaceAll("_", " "),
    tokens: bucket.tokens,
    kind: "used",
    entries: bucket.items
      .filter((item) => item.label && item.id)
      .map((item) => {
        const meta = contextEntryMetaForItem(item, bucket.id, skillDirectories);
        return {
          id: meta ? encodeContextEntryId(item.id, meta) : item.id,
          label: item.label,
          tokens: item.tokens,
          ...(item.chars === undefined ? {} : { chars: item.chars }),
          ...(meta?.filePath === undefined ? {} : { filePath: meta.filePath }),
          ...(meta?.server === undefined ? {} : { server: meta.server }),
          ...(meta?.tool === undefined ? {} : { tool: meta.tool }),
          ...(meta?.callId === undefined
            ? {}
            : { providerItemId: meta.callId }),
        };
      }),
  }));
  const remaining = Math.max(0, limit - estimatedTotal);
  const reserve =
    window.compactionTrigger == null || window.compactionTrigger === 0
      ? 0
      : Math.min(remaining, Math.max(0, limit - window.compactionTrigger));
  if (reserve)
    categories.push({
      id: "reserve",
      label: "Compaction reserve",
      kind: "reserved",
      tokens: reserve,
      entries: [],
    });
  categories.push({
    id: "free",
    label: "Free space",
    kind: "free",
    tokens: remaining - reserve,
    entries: [],
  });
  return {
    capturedAt: new Date().toISOString(),
    providerSessionId: sessionId,
    providerTurnId: null,
    model: `${window.model.providerID}/${window.model.id}`,
    usedTokens: estimatedTotal,
    contextWindowTokens: limit,
    autoCompactAtTokens:
      window.compactionTrigger && window.compactionTrigger > 0
        ? window.compactionTrigger
        : null,
    estimated: true,
    categories,
  };
}
