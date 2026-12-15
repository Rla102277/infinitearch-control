import * as factoryRosterRpc from "./rpc/roster";
import {
  useFactoryEnvironmentId,
  useFactoryRosterAddAction,
  useFactoryRosterRemoveAction,
} from "./actions";
import { useEnvironmentQuery } from "../state/query";

export function useFactoryRoster() {
  const environmentId = useFactoryEnvironmentId();
  const query = useEnvironmentQuery(
    environmentId === null
      ? null
      : factoryRosterRpc.read({
          environmentId,
          input: {},
        }),
  );
  const addAction = useFactoryRosterAddAction();
  const removeAction = useFactoryRosterRemoveAction();

  return {
    environmentId,
    roster: query.data,
    error: query.error,
    isPending: query.isPending,
    add: {
      ...addAction,
      run: async (input: Parameters<typeof addAction.run>[0]) => {
        const result = await addAction.run(input);
        if (result.ok || (result.reason === "failed" && result.rosterReason === "full"))
          query.refresh();
        return result;
      },
    },
    remove: {
      ...removeAction,
      run: async (input: Parameters<typeof removeAction.run>[0]) => {
        const result = await removeAction.run(input);
        if (result.ok || (result.reason === "failed" && result.rosterReason === "not-found"))
          query.refresh();
        return result;
      },
    },
  };
}
