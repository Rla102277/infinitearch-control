import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  type AtomCommand,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  FactoryRosterError,
  type EnvironmentId,
  type FactoryAnswerNeedInput,
  type FactoryForemanThread,
  type FactorySaveForemanThreadInput,
  type FactoryRosterAddInput,
  type FactoryRosterRemoveInput,
  type FactorySaveSpecInput,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult, type Atom } from "effect/reactivity";
import { useState } from "react";

import { connectionAtomRuntime } from "../connection/runtime";
import { newMessageId } from "~/lib/utils";
import { readThreadShell } from "../state/entities";
import {
  useConnectedEnvironmentIds,
  useEnvironmentIdentities,
  usePrimaryEnvironmentId,
} from "../state/environments";
import { useEnvironmentQuery } from "../state/query";
import { useEnvironmentsWithScope } from "../state/session";
import { threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { type ForemanSendResult, sendToForeman } from "./panels/foreman/send";
import { useFactoryReading } from "./state";
import * as factoryRosterRpc from "./rpc/roster";

/** The only writes the Factory page makes. Each hook returns the same shape. */
export type ActionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "unavailable" | "failed" };

export interface FactoryAction<Input, Result = ActionResult> {
  /** False without a connection, and for a session that may only read. */
  readonly available: boolean;
  readonly pending: boolean;
  readonly run: (input: Input) => Promise<Result>;
}

export type FactoryRosterActionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "unavailable" }
  | {
      readonly ok: false;
      readonly reason: "failed";
      readonly rosterReason?: FactoryRosterError["reason"];
    };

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
const addRosterSeat = factoryRosterRpc.add;
const removeRosterSeat = factoryRosterRpc.remove;

/** The Mac whose status `useFactoryReading` shows. */
export function useFactoryEnvironmentId(): EnvironmentId | null {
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

const isFactoryRosterError = Schema.is(FactoryRosterError);

function useFactoryRosterAction<Input, A, E>(
  command: AtomCommand<Target<Input>, A, E> & {
    readonly permissionAtom: (environmentId: EnvironmentId | null) => Atom.Atom<boolean>;
  },
): FactoryAction<Input, FactoryRosterActionResult> {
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
      if (AsyncResult.isSuccess(result)) return { ok: true };
      const error =
        result._tag === "Failure" ? Option.getOrNull(Cause.findErrorOption(result.cause)) : null;
      return isFactoryRosterError(error)
        ? { ok: false, reason: "failed", rosterReason: error.reason }
        : { ok: false, reason: "failed" };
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
  /** Ask the running turn to take the message now. Without it, or when the provider cannot, it waits its turn. */
  readonly steer?: boolean;
}

/** Message a project's Foreman thread the way the composer does; see `sendToForeman`. */
export function useForemanSendAction(): FactoryAction<ForemanSendInput, ForemanSendResult> {
  const { threads } = useForemanThreads();
  const environments = useEnvironmentIdentities();
  const operable = useEnvironmentsWithScope(environments, AuthOrchestrationOperateScope);
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const [pending, setPending] = useState(false);
  return {
    // Whether the picked thread's own environment may be operated is checked per send.
    available: operable.size > 0,
    pending,
    run: async ({ project, text, steer }) => {
      const thread = threads[project];
      setPending(true);
      return sendToForeman({
        thread,
        shell:
          thread === undefined
            ? null
            : readThreadShell(scopeThreadRef(thread.environmentId, thread.threadId)),
        operable,
        text,
        steer: steer === true,
        messageId: newMessageId(),
        createdAt: new Date().toISOString(),
        startTurn,
      }).finally(() => setPending(false));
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

export const useFactoryRosterAddAction = (): FactoryAction<
  FactoryRosterAddInput,
  FactoryRosterActionResult
> => useFactoryRosterAction(addRosterSeat);

export const useFactoryRosterRemoveAction = (): FactoryAction<
  FactoryRosterRemoveInput,
  FactoryRosterActionResult
> => useFactoryRosterAction(removeRosterSeat);
