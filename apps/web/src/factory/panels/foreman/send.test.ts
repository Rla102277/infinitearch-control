import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

import { sendToForeman } from "./send";

type StartTurnValue = Parameters<Parameters<typeof sendToForeman>[0]["startTurn"]>[0];
const environmentId = EnvironmentId.make("synthetic-environment");
const threadId = ThreadId.make("synthetic-thread");
const thread = { environmentId, threadId };
const shell = (running: boolean, overrides: Partial<EnvironmentThreadShell> = {}) =>
  ({
    environmentId,
    id: threadId,
    modelSelection: { instanceId: "synthetic-provider", model: "synthetic-model" },
    runtimeMode: "approval-required",
    interactionMode: "default",
    runtime: running ? { status: "running" } : null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingBackgroundTasks: [],
    archivedAt: null,
    deletedAt: null,
    ...overrides,
  }) as unknown as EnvironmentThreadShell;

const send = (
  overrides: Partial<Parameters<typeof sendToForeman>[0]> & { readonly running?: boolean } = {},
) => {
  const startTurn = vi.fn(async (_value: StartTurnValue) => AsyncResult.success(undefined));
  const { running = true, ...rest } = overrides;
  const result = sendToForeman({
    thread,
    shell: shell(running),
    operable: new Set([environmentId]),
    text: "Status please",
    steer: false,
    messageId: MessageId.make("synthetic-message"),
    createdAt: "2026-12-15T12:00:00.000Z",
    startTurn,
    ...rest,
  });
  return { result, startTurn };
};

describe("sendToForeman", () => {
  it("dispatches to the saved thread and queues behind a running turn by default", async () => {
    const { result, startTurn } = send();
    expect(await result).toEqual({ ok: true });
    expect(startTurn).toHaveBeenCalledWith({
      environmentId,
      input: expect.objectContaining({
        threadId,
        dispatchMode: "queue",
        message: expect.objectContaining({ text: "Status please", role: "user" }),
        modelSelection: { instanceId: "synthetic-provider", model: "synthetic-model" },
      }),
    });
  });

  it("asks the running turn to take it when steering, and only while one runs", async () => {
    const steered = send({ steer: true });
    await steered.result;
    expect(steered.startTurn.mock.calls[0]?.[0].input.dispatchMode).toBe("steer");

    const idle = send({ steer: true, running: false });
    await idle.result;
    expect(idle.startTurn.mock.calls[0]?.[0].input.dispatchMode).toBe("auto");
  });

  it("sends nothing for bad text, no thread, a gone thread or an environment it may not operate", async () => {
    for (const text of ["", "  \n", "cut\0short", "x".repeat(4_001)]) {
      const bad = send({ text });
      expect(await bad.result).toEqual({ ok: false, reason: "invalid-text" });
      expect(bad.startTurn).not.toHaveBeenCalled();
    }
    const none = send({ thread: undefined });
    expect(await none.result).toEqual({ ok: false, reason: "no-thread" });
    const gone = send({ shell: null });
    expect(await gone.result).toEqual({ ok: false, reason: "no-thread" });
    const archived = send({ shell: shell(true, { archivedAt: "2026-12-15T11:00:00.000Z" }) });
    expect(await archived.result).toEqual({ ok: false, reason: "no-thread" });
    const locked = send({ operable: new Set() });
    expect(await locked.result).toEqual({ ok: false, reason: "unavailable" });
    for (const unsent of [none, gone, archived, locked]) {
      expect(unsent.startTurn).not.toHaveBeenCalled();
    }
  });

  it("reports a failed dispatch", async () => {
    const startTurn = vi.fn(async (_value: StartTurnValue) => AsyncResult.fail("synthetic"));
    const result = await sendToForeman({ ...(await Promise.resolve(baseInput(startTurn))) });
    expect(result).toEqual({ ok: false, reason: "failed" });
  });
});

const baseInput = (startTurn: Parameters<typeof sendToForeman>[0]["startTurn"]) => ({
  thread,
  shell: shell(true),
  operable: new Set([environmentId]),
  text: "Go",
  steer: false,
  messageId: MessageId.make("synthetic-message"),
  createdAt: "2026-12-15T12:00:00.000Z",
  startTurn,
});
