import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  type AtomCommand,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  EnvironmentId,
  type FactoryAnswerNeedInput,
  type FactoryForemanThread,
  type FactorySaveForemanThreadInput,
  type FactorySaveSpecInput,
  ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import { AsyncResult, type Atom } from "effect/reactivity";
import { useState } from "react";

import { connectionAtomRuntime } from "../connection/runtime";
import { newMessageId } from "~/lib/utils";
import { readThreadShell } from "../state/entities";
import { useConnectedEnvironmentIds, usePrimaryEnvironmentId } from "../state/environments";
import { useEnvironmentQuery } from "../state/query";
import { useEnvironmentScope } from "../state/session";
import { threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { foremanThreadRow } from "./panels/foreman/threads";
import { useFactoryReading } from "./state";

/** The only writes the Factory page makes. Each hook returns the same shape. */
export type ActionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "unavailable" | "failed" };

/** A send also fails when the project has no Foreman thread to take it. */
export type ForemanSendResult = ActionResult | { readonly ok: false; readonly reason: "no-thread" };

export interface FactoryAction<Input, Result = ActionResult> {
  /** False without a connection, and for a session that may only read. */
  readonly available: boolean;
  readonly pending: boolean;
  readonly run: (input: Input) => Promise<Result>;
}

interface Target<Input> {
  readonly environmentId: EnvironmentId;
  readonly input: Input;
}

// The same request sent twice, as by a double click, is one request.
const concurrency = {
  mode: "singleFlight" as const,
  key: (target: Target<unknown>) => JSON.stringify(target),
};
const saveForemanThread = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:factory:save-foreman-thread",
  tag: WS_METHODS.factorySaveForemanThread,
  concurrency,
});
const foremanThreadsQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:factory:foreman-threads",
  tag: WS_METHODS.factoryForemanThreads,
  staleTimeMs: 60_000,
});
const checkNow = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:factory:check-now",
  tag: WS_METHODS.factoryCheckNow,
  concurrency,
});
const answerNeed = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:factory:answer-need",
  tag: WS_METHODS.factoryAnswerNeed,
  concurrency,
});
const saveSpec = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:factory:save-spec",
  tag: WS_METHODS.factorySaveSpec,
  concurrency,
});

/** The Mac whose status `useFactoryReading` shows. */
function useFactoryEnvironmentId(): EnvironmentId | null {
  const primaryId = usePrimaryEnvironmentId();
  const connectedIds = useConnectedEnvironmentIds();
  return primaryId ?? connectedIds[0] ?? null;
}

function useFactoryAction<Input, A, E>(
  command: AtomCommand<Target<Input>, A, E> & {
    readonly permissionAtom: (environmentId: EnvironmentId | null) => Atom.Atom<boolean>;
  },
): FactoryAction<Input> {
  const environmentId = useFactoryEnvironmentId();
  const available = useAtomValue(command.permissionAtom(environmentId));
  const send = useAtomCommand(command, { reportFailure: false });
  const [pending, setPending] = useState(false);
  return {
    available,
    pending,
    run: async (input) => {
      if (environmentId === null || !available) return { ok: false, reason: "unavailable" };
      setPending(true);
      const result = await send({ environmentId, input });
      setPending(false);
      return AsyncResult.isSuccess(result) ? { ok: true } : { ok: false, reason: "failed" };
    },
  };
}

const NO_FOREMAN_THREADS: Readonly<Record<string, FactoryForemanThread>> = {};

/** Each project's Foreman thread, saved on the Mac, so every device shows the same pick. */
export function useForemanThreads(): {
  readonly threads: Readonly<Record<string, FactoryForemanThread>>;
  readonly refresh: () => void;
} {
  const environmentId = useFactoryEnvironmentId();
  const query = useEnvironmentQuery(
    environmentId === null ? null : foremanThreadsQuery({ environmentId, input: {} }),
  );
  return { threads: query.data ?? NO_FOREMAN_THREADS, refresh: query.refresh };
}

/** Pick, or with a null `thread` clear, the thread that is a project's Foreman. */
export function useSaveForemanThreadAction(): FactoryAction<FactorySaveForemanThreadInput> {
  const { refresh } = useForemanThreads();
  const action = useFactoryAction(saveForemanThread);
  return {
    ...action,
    run: async (input) => {
      const result = await action.run(input);
      if (result.ok) refresh();
      return result;
    },
  };
}

export interface ForemanSendInput {
  readonly project: string;
  readonly text: string;
  /** Join the turn that is running now. Without it a message waits for that turn to end. */
  readonly steer?: boolean;
}

/**
 * Message a project's Foreman thread the way the composer does. A thread that is not working
 * takes the message as its next turn, so `steer` only has an effect while it works.
 */
export function useForemanSendAction(): FactoryAction<ForemanSendInput, ForemanSendResult> {
  const environmentId = useFactoryEnvironmentId();
  const { threads } = useForemanThreads();
  const available = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const [pending, setPending] = useState(false);
  return {
    available,
    pending,
    run: async ({ project, text, steer }) => {
      const pick = threads[project];
      if (!available) return { ok: false, reason: "unavailable" };
      if (pick === undefined) return { ok: false, reason: "no-thread" };
      const ref = scopeThreadRef(
        EnvironmentId.make(pick.environmentId),
        ThreadId.make(pick.threadId),
      );
      const shell = readThreadShell(ref);
      if (shell === null || shell.deletedAt !== null || shell.archivedAt !== null) {
        return { ok: false, reason: "no-thread" };
      }
      const working = foremanThreadRow(shell).state === "working";
      setPending(true);
      const result = await startTurn({
        environmentId: ref.environmentId,
        input: {
          threadId: ref.threadId,
          message: { messageId: newMessageId(), role: "user", text, attachments: [] },
          modelSelection: shell.modelSelection,
          runtimeMode: shell.runtimeMode,
          interactionMode: shell.interactionMode,
          dispatchMode: working ? (steer === true ? "steer" : "queue") : "auto",
          createdAt: new Date().toISOString(),
        },
      });
      setPending(false);
      return AsyncResult.isSuccess(result) ? { ok: true } : { ok: false, reason: "failed" };
    },
  };
}

/** Run the capacity probe now, up to a minute or so, then read the status again. */
export function useCheckNowAction(): FactoryAction<Record<string, never>> {
  const { refresh } = useFactoryReading();
  const action = useFactoryAction(checkNow);
  return {
    ...action,
    run: async () => {
      const result = await action.run({});
      if (result.ok) refresh();
      return result;
    },
  };
}

/** Answer a Needs you item that is a choice (a pick or a decision) with one of its `choices`. */
export const useAnswerNeedAction = (): FactoryAction<FactoryAnswerNeedInput> =>
  useFactoryAction(answerNeed);

/** Save a spec for a project, in the house format. */
export const useSaveSpecAction = (): FactoryAction<FactorySaveSpecInput> =>
  useFactoryAction(saveSpec);
