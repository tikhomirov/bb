// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it } from "vitest";
import { conversationRow, turnRow } from "@/test/fixtures/thread-timeline-rows";
import { ThreadTimelineRows } from "./ThreadTimelineRows";
import {
  resetPluginSlotStoreForTest,
  setPluginSlotRegistrations,
} from "@/lib/plugin-slots";
import { makePluginRegistrationSet } from "@/test/fixtures/plugins";

afterEach(() => {
  cleanup();
  resetPluginSlotStoreForTest();
});

function registerActionRowTime() {
  setPluginSlotRegistrations(
    "fixture",
    makePluginRegistrationSet({
      messageMetadata: [
        {
          id: "time",
          placement: "actionRow",
          component: () => <span>3:13</span>,
        },
      ],
    }),
  );
}

function renderTimeline(outputTokens?: number) {
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient()}>
        <ThreadTimelineRows
          threadId="thr_main"
          timelineRows={[
            turnRow({
              id: "turn",
              turnId: "turn-1",
              threadId: "thr_main",
              startedAt: 1,
              durationMs: 5_000,
              ...(outputTokens === undefined ? {} : { outputTokens }),
              children: [],
            }),
            conversationRow({
              id: "assistant",
              role: "assistant",
              text: "Answer",
              turnId: "turn-1",
              threadId: "thr_main",
              startedAt: 5_002,
            }),
          ]}
          threadRuntimeDisplayStatus="idle"
        />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe("ThreadTimelineRows token rate", () => {
  it("shows token rate after the message time for assistant replies", () => {
    registerActionRowTime();
    renderTimeline(779);

    const time = screen.getByText("3:13");
    const rate = screen.getByText("155.8 tok/s");
    expect(
      time.compareDocumentPosition(rate) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(rate.closest("[data-message-action-metadata]")).not.toBeNull();
    expect(screen.queryByText(/Worked for.*tok\/s/)).toBeNull();
  });

  it("does not show token rate when the turn has no output tokens", () => {
    registerActionRowTime();
    renderTimeline();

    expect(screen.getByText("3:13")).toBeDefined();
    expect(screen.queryByText(/tok\/s/)).toBeNull();
  });
});
