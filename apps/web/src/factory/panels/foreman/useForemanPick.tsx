import type { ReactNode } from "react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";

import {
  useAllEnvironmentShellsBootstrapped,
  useProjects,
  useThreadShell,
} from "../../../state/entities";
import { useEnvironmentIdentities } from "../../../state/environments";
import { useForemanThreads } from "../../actions";
import { type ForemanPick, resolveForemanPick } from "./threads";

/** What a project's saved Foreman thread is now, from the same thread state the sidebar reads. */
export function useForemanPick(project: string) {
  const { threads } = useForemanThreads();
  const picked = threads[project];
  const loaded = useAllEnvironmentShellsBootstrapped();
  const projects = useProjects();
  const environments = useEnvironmentIdentities();
  const ref = picked === undefined ? null : scopeThreadRef(picked.environmentId, picked.threadId);
  const shell = useThreadShell(ref);
  const pick: ForemanPick = resolveForemanPick(picked, shell, loaded, {
    projectName:
      projects.find(
        (candidate) =>
          candidate.environmentId === shell?.environmentId && candidate.id === shell.projectId,
      )?.title ?? "",
    environmentLabel:
      environments.find((environment) => environment.environmentId === picked?.environmentId)
        ?.label ?? "",
  });
  return { pick, ref };
}

/** Gives a render function the project's Foreman pick, for a parent that holds the project in state. */
export function ForemanPickGate({
  project,
  children,
}: {
  readonly project: string;
  readonly children: (pick: ForemanPick) => ReactNode;
}) {
  return children(useForemanPick(project).pick);
}
