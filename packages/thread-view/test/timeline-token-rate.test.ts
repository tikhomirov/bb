import { describe, expect, it } from "vitest";
import { turnScope } from "@bb/domain";
import type { ThreadEventRow } from "@bb/domain";
import {
  buildThreadTimelineFromEvents,
  buildTimelineRowTitle,
  completedTurnTokenRate,
  formatThreadTimelineText,
  type BuildTimelineRowTitleOptions,
} from "../src/index.js";
import { formatTimelineDecorationText } from "../src/timeline-row-title.js";
import { EMPTY_ACCEPTED_CLIENT_REQUEST_CONTEXT } from "../src/accepted-client-request-context.js";
import {
  createTimelineEventFactory,
  decodeThreadEventRow,
} from "./timeline-test-harness.js";
import type { TimelineViewTurnRow } from "../src/timeline-view.js";

const TITLE_OPTIONS: BuildTimelineRowTitleOptions = {
  summaryStyle: "bundle",
  workStyle: "default",
};

const CLI_TITLE_OPTIONS: BuildTimelineRowTitleOptions = {
  ...TITLE_OPTIONS,
  showTurnTokenRate: true,
};

function turnRow(
  overrides: Partial<TimelineViewTurnRow> & { outputTokens?: number },
): TimelineViewTurnRow {
  return {
    id: "row-turn-1",
    threadId: "thread-1",
    turnId: "turn-1",
    sourceSeqStart: 1,
    sourceSeqEnd: 6,
    createdAt: 1,
    startedAt: 1,
    kind: "turn",
    status: "completed",
    summaryCount: 1,
    completedAt: 5_001,
    children: [],
    ...overrides,
  };
}

function tokenUsageRow(args: {
  createdAt: number;
  outputTokens: number;
  seq: number;
  totalOutputTokens?: number;
  turnId: string;
}): ThreadEventRow {
  const last = {
    cachedInputTokens: 0,
    inputTokens: 0,
    outputTokens: args.outputTokens,
    reasoningOutputTokens: 0,
    totalTokens: args.outputTokens,
  };
  const totalOutputTokens = args.totalOutputTokens ?? args.outputTokens;
  const total = {
    cachedInputTokens: 0,
    inputTokens: 0,
    outputTokens: totalOutputTokens,
    reasoningOutputTokens: 0,
    totalTokens: totalOutputTokens,
  };
  return {
    id: `evt-token-usage-${args.seq}`,
    scope: turnScope(args.turnId),
    threadId: "thread-1",
    seq: args.seq,
    createdAt: args.createdAt,
    type: "thread/tokenUsage/updated",
    data: {
      providerThreadId: "provider-thread-1",
      tokenUsage: {
        last,
        modelContextWindow: null,
        total,
      },
    },
  };
}

describe("token rate for completed turns", () => {
  it("adds a token-rate decoration to the CLI captured-duration title", () => {
    const title = buildTimelineRowTitle(
      turnRow({ completedAt: 5_001, outputTokens: 779, startedAt: 1 }),
      CLI_TITLE_OPTIONS,
    );

    expect(title.decorations).toContainEqual({
      kind: "token-rate",
      tokensPerSecond: 155.8,
    });
    expect(title.plain).toBe("Worked for (5s) 155.8 tok/s");
  });

  it("omits the token-rate decoration from the default UI title", () => {
    const title = buildTimelineRowTitle(
      turnRow({ completedAt: 5_001, outputTokens: 779, startedAt: 1 }),
      TITLE_OPTIONS,
    );

    expect(title.plain).toBe("Worked for (5s)");
    expect(
      title.decorations.some((decoration) => decoration.kind === "token-rate"),
    ).toBe(false);
  });

  it("computes the completed turn token rate", () => {
    expect(
      completedTurnTokenRate({
        completedAt: 5_001,
        outputTokens: 779,
        startedAt: 1,
        status: "completed",
      }),
    ).toBe(155.8);
    expect(
      completedTurnTokenRate({
        completedAt: 1_001,
        outputTokens: 779,
        startedAt: 1,
        status: "completed",
      }),
    ).toBeNull();
    expect(
      completedTurnTokenRate({
        completedAt: null,
        outputTokens: 779,
        startedAt: 1,
        status: "pending",
      }),
    ).toBeNull();
  });

  it("keeps the title unchanged when the turn reports no output tokens", () => {
    const title = buildTimelineRowTitle(turnRow({}), CLI_TITLE_OPTIONS);

    expect(title.plain).toBe("Worked for (5s)");
    expect(
      title.decorations.some((decoration) => decoration.kind === "token-rate"),
    ).toBe(false);
  });

  it("omits the decoration when the turn duration is at or below 1 second", () => {
    const title = buildTimelineRowTitle(
      turnRow({ completedAt: 900, outputTokens: 779, startedAt: 1 }),
      CLI_TITLE_OPTIONS,
    );

    expect(title.plain).toBe("Worked for (899ms)");
    expect(
      title.decorations.some((decoration) => decoration.kind === "token-rate"),
    ).toBe(false);
  });

  it("omits the decoration at exactly 1 second of duration", () => {
    const title = buildTimelineRowTitle(
      turnRow({ completedAt: 1_001, outputTokens: 779, startedAt: 1 }),
      CLI_TITLE_OPTIONS,
    );

    expect(
      title.decorations.some((decoration) => decoration.kind === "token-rate"),
    ).toBe(false);
  });

  it("adds the decoration just past 1 second of duration", () => {
    const title = buildTimelineRowTitle(
      turnRow({ completedAt: 1_002, outputTokens: 779, startedAt: 1 }),
      CLI_TITLE_OPTIONS,
    );

    expect(title.decorations).toContainEqual({
      kind: "token-rate",
      tokensPerSecond: 779 / 1.001,
    });
  });

  it("omits the decoration for pending turns", () => {
    const title = buildTimelineRowTitle(
      turnRow({
        completedAt: null,
        outputTokens: 779,
        status: "pending",
      }),
      CLI_TITLE_OPTIONS,
    );

    expect(title.plain).toBe("Working");
    expect(
      title.decorations.some((decoration) => decoration.kind === "token-rate"),
    ).toBe(false);
  });

  it("renders the token-rate decoration text", () => {
    expect(
      formatTimelineDecorationText({
        kind: "token-rate",
        tokensPerSecond: 155.8,
      }),
    ).toBe("155.8 tok/s");
  });

  it("stamps summed output tokens onto turn rows and renders them in CLI text", () => {
    const event = createTimelineEventFactory({ threadId: "thread-1" });
    const events = [
      event.turnStarted({ seq: 1, turnId: "turn-1" }),
      event.commandStarted({
        command: "pnpm test",
        itemId: "cmd-1",
        seq: 2,
        turnId: "turn-1",
      }),
      event.commandCompleted({
        command: "pnpm test",
        itemId: "cmd-1",
        seq: 3,
        turnId: "turn-1",
      }),
      event.turnCompleted({ createdAt: 5_001, seq: 6, turnId: "turn-1" }),
    ];
    const tokenUsageEvents = [
      decodeThreadEventRow(
        tokenUsageRow({
          createdAt: 4,
          outputTokens: 300,
          seq: 4,
          totalOutputTokens: 300,
          turnId: "turn-1",
        }),
      ),
      decodeThreadEventRow(
        tokenUsageRow({
          createdAt: 5,
          outputTokens: 479,
          seq: 5,
          totalOutputTokens: 779,
          turnId: "turn-1",
        }),
      ),
      decodeThreadEventRow(
        tokenUsageRow({
          createdAt: 5,
          outputTokens: 9_999,
          seq: 7,
          turnId: "turn-2",
        }),
      ),
    ];

    const timeline = buildThreadTimelineFromEvents({
      acceptedClientRequestContext: EMPTY_ACCEPTED_CLIENT_REQUEST_CONTEXT,
      contextWindowEvents: [],
      events: events.map(decodeThreadEventRow),
      options: {
        completedTurnDisplay: "collapse",
        includeDiagnosticOperations: false,
        includeNestedRows: true,
        isLatestPage: true,
        omitSettledDelegationChildRows: false,
        summarizeShellCommands: true,
        threadStatus: "idle",
        threadName: "",
        workspaceRoot: null,
      },
      tokenUsageEvents,
    });

    expect(timeline.rows).toContainEqual(
      expect.objectContaining({
        kind: "turn",
        outputTokens: 779,
        turnId: "turn-1",
      }),
    );
    expect(
      formatThreadTimelineText(timeline.rows, {
        color: false,
        verbose: true,
      }),
    ).toContain("Worked for (5s) 155.8 tok/s");
  });
});
