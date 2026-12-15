import type { StartThreadTurnInput } from "@t3tools/client-runtime/operations";
import {
  type EnvironmentId,
  FactoryMessageText,
  type FactoryForemanThread,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";

import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { foremanThreadState } from "./threads";

export const isForemanMessage = Schema.is(FactoryMessageText);

export type ForemanSendResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "unavailable" | "failed" | "no-thread" | "invalid-text";
    };

/**
 * Sends `text` to the saved Foreman thread as the composer would. A message waits behind a running
 * turn; with `steer` it asks that turn to take it now. A thread that is not working takes it as
 * its next turn, so `steer` only has an effect while it works.
 */
export async function sendToForeman(input: {
  readonly thread: FactoryForemanThread | undefined;
  /** The thread's current shell, or null when this app no longer lists it. */
  readonly shell: EnvironmentThreadShell | null;
  readonly operable: ReadonlySet<EnvironmentId>;
  readonly text: string;
  readonly steer: boolean;
  readonly messageId: StartThreadTurnInput["message"]["messageId"];
  readonly createdAt: string;
  readonly startTurn: (value: {
    readonly environmentId: EnvironmentId;
    readonly input: StartThreadTurnInput;
  }) => Promise<AsyncResult.AsyncResult<unknown, unknown>>;
}): Promise<ForemanSendResult> {
  const { thread, shell } = input;
  if (!isForemanMessage(input.text)) return { ok: false, reason: "invalid-text" };
  if (thread === undefined) return { ok: false, reason: "no-thread" };
  if (shell === null || shell.deletedAt !== null || shell.archivedAt !== null) {
    return { ok: false, reason: "no-thread" };
  }
  if (!input.operable.has(thread.environmentId)) return { ok: false, reason: "unavailable" };
  const working = foremanThreadState(shell) === "working";
  const result = await input.startTurn({
    environmentId: thread.environmentId,
    input: {
      threadId: thread.threadId,
      message: { messageId: input.messageId, role: "user", text: input.text, attachments: [] },
      modelSelection: shell.modelSelection,
      runtimeMode: shell.runtimeMode,
      interactionMode: shell.interactionMode,
      dispatchMode: working ? (input.steer ? "steer" : "queue") : "auto",
      createdAt: input.createdAt,
    },
  });
  return AsyncResult.isSuccess(result) ? { ok: true } : { ok: false, reason: "failed" };
}
