import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { ContextCategory, ContextSnapshot } from "@bb/domain";

const preferences = z.object({
  user: z.array(
    z.object({
      providerID: z.string(),
      modelID: z.string(),
      visibility: z.enum(["show", "hide"]),
    }),
  ),
});

export function hiddenOpenCodeModels(env: NodeJS.ProcessEnv): Set<string> {
  const home = env.HOME || os.homedir();
  const config =
    process.platform === "darwin"
      ? path.join(home, "Library", "Application Support")
      : process.platform === "win32"
        ? env.APPDATA
        : env.XDG_CONFIG_HOME || path.join(home, ".config");
  const hidden = new Set<string>();
  if (!config) return hidden;
  let database: DatabaseSync | undefined;
  try {
    database = new DatabaseSync(
      path.join(config, "ai.opencode.desktop", "drafts.sqlite"),
      { readOnly: true },
    );
    const row = database
      .prepare("SELECT value FROM state WHERE name = ? AND key = ?")
      .get("opencode.global.dat", "model");
    if (typeof row?.value === "string") {
      for (const model of preferences.parse(JSON.parse(row.value)).user) {
        if (model.visibility === "hide")
          hidden.add(`${model.providerID}/${model.modelID}`);
      }
    }
  } catch {
    return hidden;
  } finally {
    database?.close();
  }
  return hidden;
}

const tokens = z.number().int().nonnegative();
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
        items: z.array(z.object({ id: z.string(), label: z.string(), tokens })),
      }),
    ),
  }),
});

export function openCodeContextSnapshot(
  value: unknown,
  sessionId: string,
  fallbackWindowTokens: number | null = null,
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
    entries: bucket.items.filter((item) => item.label && item.id),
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
