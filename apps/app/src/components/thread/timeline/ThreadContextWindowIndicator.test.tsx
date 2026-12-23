// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ThreadContextWindowCard } from "./ThreadContextWindowIndicator";
import { formatUsageCost } from "./thread-context-window-usage";

afterEach(() => {
  cleanup();
});

describe("ThreadContextWindowCard", () => {
  it("shows the cache hit rate and an estimated session cost", () => {
    const cost = { amount: 0.71, currency: "USD", estimated: true };
    render(
      <ThreadContextWindowCard
        usage={{
          usedTokens: 365_000,
          modelContextWindow: 1_000_000,
          estimated: true,
          cacheHitRate: 0.979,
          cost,
        }}
      />,
    );

    expect(screen.getByText("Cache hit rate")).toBeDefined();
    expect(screen.getByText("98%")).toBeDefined();
    expect(screen.getByText("Estimated cost")).toBeDefined();
    const costRow = screen.getByTitle(
      "Approximate cost from token usage and model pricing",
    );
    expect(
      costRow.textContent
        ?.replace(/\s/g, " ")
        .includes(formatUsageCost(cost).replace(/\s/g, " ")),
    ).toBe(true);
  });

  it("keeps the session cost label for provider-reported cost", () => {
    render(
      <ThreadContextWindowCard
        usage={{
          usedTokens: 365_000,
          modelContextWindow: 1_000_000,
          estimated: false,
          cost: { amount: 1.25, currency: "USD" },
        }}
      />,
    );

    expect(screen.getByText("Session cost")).toBeDefined();
    expect(screen.queryByText("Estimated cost")).toBeNull();
    expect(screen.queryByText("Cache hit rate")).toBeNull();
  });
});
