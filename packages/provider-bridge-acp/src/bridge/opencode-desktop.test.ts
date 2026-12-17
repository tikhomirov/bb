import { describe, expect, it } from "vitest";
import { openCodeContextSnapshot } from "./opencode-desktop.js";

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
