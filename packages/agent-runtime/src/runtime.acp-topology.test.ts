import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { createProcessLifeline } from "@bb/test-helpers";
import { createAgentRuntime } from "./runtime.js";
import { promptTextInput } from "./test/prompt-input.js";
import {
  createScriptedEchoLaunch,
  fullRuntimeOptions,
  waitForRuntimeState,
  withBridgeLaunch,
} from "./test/runtime-test-harness.js";
import type { AgentRuntime } from "./types.js";

const acpBridgeModulePath = fileURLToPath(
  new URL("../../provider-bridge-acp/src/bridge/bridge.ts", import.meta.url),
);
const fakeAgentPath = fileURLToPath(
  new URL(
    "../../provider-bridge-acp/src/bridge/fake-acp-agent.mjs",
    import.meta.url,
  ),
);

describe("acp process topology", () => {
  let workspaceDir: string;
  const runtimes: AgentRuntime[] = [];

  beforeEach(() => {
    workspaceDir = mkdtempSync(join(tmpdir(), "bb-acp-topology-"));
  });

  afterEach(async () => {
    await Promise.all(runtimes.splice(0).map((runtime) => runtime.shutdown()));
    rmSync(workspaceDir, { recursive: true, force: true });
  });

  it.each([false, true])(
    "prepares Plan without prompting; empty acknowledgement: %s",
    async (emptyAck) => {
      const requestLog = join(workspaceDir, "requests.ndjson");
      const runtime = withBridgeLaunch(
        createAgentRuntime({
          workspacePath: workspaceDir,
          env: {},
          onEvent: () => {},
          onProcessExit: () => {},
          onToolCall: async () => ({ contentItems: [], success: true }),
        }),
        createScriptedEchoLaunch({
          pluginId: "provider-acp",
          digest: "acp-v1",
          modulePath: acpBridgeModulePath,
          capabilities: { fork: "tip" },
          providerOptions: {
            acpDialect: "opencode",
            acpLaunchSpec: {
              displayName: "Fake ACP",
              command: process.execPath,
              args: [fakeAgentPath],
              env: {
                FAKE_ACP_REQUEST_LOG: requestLog,
                FAKE_ACP_SESSION_OPTIONS: "1",
                FAKE_ACP_SESSION_OPTION_ID: "mode",
                ...(emptyAck ? { FAKE_ACP_SESSION_OPTION_ACK_ONLY: "1" } : {}),
              },
            },
          },
        }),
      );
      runtimes.push(runtime);
      const start = runtime.startThread({
        environmentId: "env-1",
        projectId: "p1",
        providerId: "acp",
        threadId: "plan-thread",
        options: {
          ...fullRuntimeOptions,
          sessionOptions: { mode: "plan" },
        },
      });
      if (emptyAck) {
        await expect(start).rejects.toThrow("OpenCode Plan was not confirmed");
        expect(runtime.hasThread("plan-thread")).toBe(false);
      } else {
        const session = await start;
        expect(session.providerThreadId).not.toBe("");
        expect(runtime.hasThread("plan-thread")).toBe(true);
      }
      const requests = () =>
        readFileSync(requestLog, "utf8")
          .trim()
          .split("\n")
          .map(
            (line) =>
              JSON.parse(line) as {
                method: string;
                params?: { sessionId?: string };
              },
          );
      const setup = requests();
      expect(
        setup.filter((request) => request.method === "session/new"),
      ).toHaveLength(1);
      const plan = setup.find(
        (request) => request.method === "session/set_config_option",
      );
      expect(plan?.params?.sessionId).toBeTruthy();
      expect(setup.some((request) => request.method === "session/prompt")).toBe(
        false,
      );

      if (!emptyAck) {
        await runtime.runTurn({
          threadId: "plan-thread",
          additionalDirectories: [],
          additionalWorkspaceWriteRoots: [],
          clientRequestId: "creq_23456789ab",
          input: [promptTextInput({ text: "Synthetic first user message" })],
          options: {
            ...fullRuntimeOptions,
            sessionOptions: { mode: "plan" },
          },
        });
        await waitForRuntimeState({
          label: "first prompt on the confirmed ACP session",
          predicate: () =>
            requests().some((request) => request.method === "session/prompt"),
        });
        const afterFirstTurn = requests();
        expect(
          afterFirstTurn.filter((request) => request.method === "session/new"),
        ).toHaveLength(1);
        const prompts = afterFirstTurn.filter(
          (request) => request.method === "session/prompt",
        );
        expect(prompts).toHaveLength(1);
        expect(prompts[0]?.params?.sessionId).toBe(plan?.params?.sessionId);
      }
    },
  );

  it("reaps the agent under construction when the runtime times out thread construction", async () => {
    const setTimeoutReal = setTimeout;
    const readyFile = join(workspaceDir, "agent-ready");
    const lifeline = await createProcessLifeline();
    onTestFinished(() => lifeline.close());
    const lifelinePreloadPath = join(workspaceDir, "agent-lifeline.mjs");
    writeFileSync(lifelinePreloadPath, lifeline.holdSource("agent"));
    const runtime = withBridgeLaunch(
      createAgentRuntime({
        workspacePath: workspaceDir,
        env: {},
        onEvent: () => {},
        onProcessExit: () => {},
        onToolCall: async () => ({ contentItems: [], success: true }),
        threadCreation: { requestTimeoutMs: 300 },
      }),
      createScriptedEchoLaunch({
        pluginId: "provider-acp",
        digest: "acp-v1",
        modulePath: acpBridgeModulePath,
        capabilities: { fork: "tip" },
        providerOptions: {
          acpLaunchSpec: {
            displayName: "Fake ACP",
            command: process.execPath,
            args: [
              "--import",
              pathToFileURL(lifelinePreloadPath).href,
              fakeAgentPath,
            ],
            env: {
              FAKE_ACP_SESSION_NEW_DELAY_MS: "60000",
              FAKE_ACP_READY_FILE: readyFile,
            },
          },
        },
      }),
    );
    runtimes.push(runtime);

    await runtime.ensureProvider({ providerId: "acp" });
    const constructionDeadlines: Array<() => void> = [];
    const constructionTimeout = vi
      .fn<typeof setTimeout>()
      .mockImplementation((callback, delay, ...args) => {
        if (delay !== 300) return setTimeoutReal(callback, delay, ...args);
        const timer = setTimeoutReal(callback, 60_000, ...args);
        constructionDeadlines.push(() => {
          clearTimeout(timer);
          callback(...args);
        });
        return timer;
      });
    vi.stubGlobal("setTimeout", constructionTimeout);
    try {
      const outcome = runtime
        .startThread({
          environmentId: "env-1",
          projectId: "p1",
          providerId: "acp",
          threadId: "t1",
          options: fullRuntimeOptions,
        })
        .then(
          () => null,
          (error: unknown) => error,
        );
      await waitForRuntimeState({
        label: "the agent and its construction deadline are ready",
        predicate: () =>
          existsSync(readyFile) && constructionDeadlines.length === 1,
        timeoutMs: 10_000,
      });
      vi.unstubAllGlobals();
      const expire = constructionDeadlines[0];
      if (expire === undefined)
        throw new Error("No construction deadline was armed");
      expire();
      const error = await outcome;
      expect(error).toBeInstanceOf(Error);
      expect(String(error)).toMatch(/timed out/i);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(runtime.hasThread("t1")).toBe(false);
    const [agent] = await lifeline.waitForHolders(1);
    await agent?.exited;
    expect(runtime.listRunningProviders()).toEqual([]);
  }, 30_000);
});
