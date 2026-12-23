import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  openCodeContextSnapshot,
  openCodeCostEstimate,
  openCodeModelFilter,
  openCodeModelPrices,
  openCodeSessionUsage,
} from "./opencode-desktop.js";

function writeModelPreferences(
  dbPath: string,
  user: readonly {
    providerID: string;
    modelID: string;
    visibility: "show" | "hide";
  }[],
): void {
  mkdirSync(path.dirname(dbPath), { recursive: true });
  const database = new DatabaseSync(dbPath);
  try {
    database.exec(
      "CREATE TABLE state (name TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (name, key))",
    );
    database
      .prepare(
        "INSERT INTO state (name, key, value, updated_at) VALUES (?, ?, ?, ?)",
      )
      .run(
        "opencode.global.dat",
        "model",
        JSON.stringify({ favorite: [], recent: [], user, variant: {} }),
        1,
      );
  } finally {
    database.close();
  }
}

function report(overrides?: {
  sessionID?: string;
  estimatedTotal?: number;
  limit?: number;
  compactionTrigger?: number | null;
}) {
  return {
    data: {
      sessionID: overrides?.sessionID ?? "ses_test",
      estimatedTotal: overrides?.estimatedTotal ?? 163105,
      window: {
        limit: overrides?.limit ?? 272000,
        compactionTrigger:
          overrides?.compactionTrigger === undefined
            ? 231200
            : overrides.compactionTrigger,
        model: { providerID: "openai", id: "gpt-6-luna" },
      },
      buckets: [
        {
          id: "chat",
          tokens: 100000,
          items: [{ id: "msg_1", label: "Привет", tokens: 100000 }],
        },
        {
          id: "skills",
          tokens: 63105,
          items: [],
        },
      ],
    },
  };
}

describe("openCodeContextSnapshot", () => {
  it("maps used, reserve, and free space into a snapshot", () => {
    const snapshot = openCodeContextSnapshot(report(), "ses_test");
    expect(snapshot).toBeDefined();
    expect(snapshot?.contextWindowTokens).toBe(272000);
    expect(snapshot?.usedTokens).toBe(163105);
    expect(snapshot?.autoCompactAtTokens).toBe(231200);
    expect(snapshot?.model).toBe("openai/gpt-6-luna");
    expect(snapshot?.categories.map((category) => category.id)).toEqual([
      "chat",
      "skills",
      "reserve",
      "free",
    ]);
    expect(
      snapshot?.categories.reduce((sum, category) => sum + category.tokens, 0),
    ).toBe(272000);
    expect(snapshot?.categories.find((c) => c.id === "reserve")?.tokens).toBe(
      40800,
    );
    expect(snapshot?.categories.find((c) => c.id === "free")?.tokens).toBe(
      68095,
    );
  });

  it("falls back to the session window when OpenCode reports no limit", () => {
    const snapshot = openCodeContextSnapshot(
      report({ limit: 0, compactionTrigger: null }),
      "ses_test",
      131072,
    );
    expect(snapshot?.contextWindowTokens).toBe(131072);
    expect(snapshot?.autoCompactAtTokens).toBeNull();
    expect(snapshot?.categories.map((category) => category.id)).toEqual([
      "chat",
      "skills",
      "free",
    ]);
  });

  it("returns undefined when neither report nor fallback provides a window", () => {
    expect(
      openCodeContextSnapshot(
        report({ limit: 0, compactionTrigger: null }),
        "ses_test",
      ),
    ).toBeUndefined();
    expect(
      openCodeContextSnapshot(
        report({ limit: 0, compactionTrigger: null }),
        "ses_test",
        0,
      ),
    ).toBeUndefined();
  });

  it("ignores reports for another session", () => {
    expect(
      openCodeContextSnapshot(report({ sessionID: "ses_other" }), "ses_test"),
    ).toBeUndefined();
  });
});

describe("openCodeModelFilter", () => {
  it("keeps only models explicitly shown in the OpenCode Rune database", () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "bb-opencode-test-"));
    try {
      const dataHome = path.join(home, ".local", "share");
      writeModelPreferences(
        path.join(dataHome, "rune-opencode.stable", "opencode.sqlite"),
        [
          {
            providerID: "opencode-go",
            modelID: "hy4-flash",
            visibility: "hide",
          },
          { providerID: "opencode-go", modelID: "kimi-k3", visibility: "show" },
          {
            providerID: "openrouter",
            modelID: "z-ai/glm-5.3-free",
            visibility: "show",
          },
          {
            providerID: "openai",
            modelID: "gpt-6.1-terra",
            visibility: "hide",
          },
        ],
      );
      const filter = openCodeModelFilter({
        HOME: home,
        XDG_DATA_HOME: dataHome,
      });
      expect(filter).not.toBeNull();
      expect(filter?.("opencode-go/kimi-k3")).toBe(true);
      expect(filter?.("openrouter/z-ai/glm-5.3-free")).toBe(true);
      expect(filter?.("opencode-go/hy4-flash")).toBe(false);
      expect(filter?.("openai/gpt-6.1-terra")).toBe(false);
      // Models missing from Rune's user list are disabled in OpenCode Rune.
      expect(filter?.("openrouter/google/gemma-4-26b-a4b-it-free")).toBe(false);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("falls back to the legacy OpenCode Desktop drafts database", () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "bb-opencode-test-"));
    try {
      const configHome = path.join(home, ".config");
      const dataHome = path.join(home, ".local", "share");
      mkdirSync(dataHome, { recursive: true });
      writeModelPreferences(
        path.join(configHome, "ai.opencode.desktop", "drafts.sqlite"),
        [
          {
            providerID: "openai",
            modelID: "gpt-6.1-terra",
            visibility: "hide",
          },
          { providerID: "openai", modelID: "gpt-6-luna", visibility: "show" },
        ],
      );
      const filter = openCodeModelFilter({
        HOME: home,
        XDG_CONFIG_HOME: configHome,
        XDG_DATA_HOME: dataHome,
      });
      expect(filter?.("openai/gpt-6.1-terra")).toBe(false);
      expect(filter?.("openai/gpt-6-luna")).toBe(true);
      expect(filter?.("openai/gpt-6.3-astra")).toBe(true);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("returns null when no OpenCode state database exists", () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "bb-opencode-test-"));
    try {
      const dataHome = path.join(home, ".local", "share");
      mkdirSync(dataHome, { recursive: true });
      expect(
        openCodeModelFilter({
          HOME: home,
          XDG_CONFIG_HOME: path.join(home, ".config"),
          XDG_DATA_HOME: dataHome,
        }),
      ).toBeNull();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("openCodeCostEstimate", () => {
  const session = {
    data: {
      model: { id: "deepseek-v4.1-flash", providerID: "opencode-go" },
      cost: 0,
      tokens: {
        input: 1_000_000,
        output: 100_000,
        reasoning: 50_000,
        cache: { read: 2_000_000, write: 500_000 },
      },
    },
  };
  const modelList = {
    data: [
      {
        id: "deepseek-v4.1-flash",
        providerID: "opencode-go",
        cost: [
          {
            input: 0.15,
            output: 0.6,
            cache: { read: 0.003, write: 0.05 },
          },
        ],
      },
    ],
  };

  it("estimates session cost from token totals and model pricing", () => {
    const usage = openCodeSessionUsage(session);
    expect(usage).toBeDefined();
    const estimate = openCodeCostEstimate(
      usage!,
      openCodeModelPrices(modelList),
    );
    expect(estimate?.currency).toBe("USD");
    expect(estimate?.estimated).toBe(true);
    expect(estimate?.amount).toBeCloseTo(0.271);
  });

  it("uses a provider-reported cost without marking it estimated", () => {
    const usage = openCodeSessionUsage({
      ...session,
      data: { ...session.data, cost: 1.25 },
    });
    expect(openCodeCostEstimate(usage!)).toEqual({
      amount: 1.25,
      currency: "USD",
    });
  });

  it("returns no estimate when the model has no pricing", () => {
    const usage = openCodeSessionUsage(session);
    expect(openCodeCostEstimate(usage!, new Map())).toBeUndefined();
    expect(openCodeSessionUsage({ data: {} })).toBeUndefined();
  });
});
