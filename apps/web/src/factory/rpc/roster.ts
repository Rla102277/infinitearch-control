import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import { WS_METHODS } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../../connection/runtime";

const concurrency = {
  mode: "singleFlight" as const,
  key: (target: unknown) => JSON.stringify(target),
};

export const read = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:factory:roster",
  tag: WS_METHODS.factoryRosterRead,
});

export const add = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:factory:roster:add",
  tag: WS_METHODS.factoryRosterAdd,
  concurrency,
});

export const remove = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:factory:roster:remove",
  tag: WS_METHODS.factoryRosterRemove,
  concurrency,
});
