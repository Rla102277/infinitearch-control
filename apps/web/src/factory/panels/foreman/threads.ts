import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import type {
  EnvironmentId,
  FactoryForemanThread,
  OrchestrationV2ProjectedTurnItem,
  ThreadId,
} from "@t3tools/contracts";
import { formatModelSlugName } from "@t3tools/shared/model";
import * as DateTime from "effect/DateTime";

export type ForemanThreadState = "working" | "waiting" | "done" | "errored" | "offline";

/** One of this app's threads, as the Foreman picker and the state line show it. */
export interface ForemanThreadRow {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly title: string;
  /** The app project the thread belongs to, and the environment it runs in. */
  readonly projectName: string;
  readonly environmentLabel: string;
  readonly provider: string;
  readonly model: string;
  readonly state: ForemanThreadState;
  /** Epoch milliseconds. */
  readonly updatedAt: number;
  readonly archived: boolean;
}

export const foremanThreadState = (shell: EnvironmentThreadShell): ForemanThreadState => {
  switch (resolveThreadListStatus(shell)) {
    case "connecting":
    case "reconnecting":
    case "offline":
      return "offline";
    case "preparing":
    case "working":
      return "working";
    case "approval":
    case "input":
    case "action":
    case "request":
    case "waiting":
      return "waiting";
    case "failed":
    case "limited":
      return "errored";
    case "ready":
      return "done";
  }
};

interface ForemanThreadLabels {
  readonly projectName: string;
  readonly environmentLabel: string;
}

const foremanThreadRow = (
  shell: EnvironmentThreadShell,
  labels: ForemanThreadLabels,
): ForemanThreadRow => ({
  environmentId: shell.environmentId,
  threadId: shell.id,
  title: shell.title,
  ...labels,
  provider: shell.modelSelection.instanceId,
  model: formatModelSlugName(shell.modelSelection.model),
  state: foremanThreadState(shell),
  updatedAt: Date.parse(shell.updatedAt),
  archived: shell.archivedAt !== null,
});

const norm = (text: string) => text.trim().toLowerCase();

export interface ForemanCandidates {
  /** `project`: threads of the app project that carries the factory project's name. `all`: none does. */
  readonly scope: "project" | "all";
  readonly rows: ReadonlyArray<ForemanThreadRow>;
}

/**
 * The threads a project's Foreman may be: live threads, in environments the caller can operate, of
 * the app projects that carry the factory project's name, key or repo name. With no such project
 * the list is every live thread of those environments and says so (`scope: "all"`). Newest first.
 */
export function foremanCandidates(
  shells: ReadonlyArray<EnvironmentThreadShell>,
  appProjects: ReadonlyArray<{
    readonly environmentId: string;
    readonly id: string;
    readonly title: string;
    readonly workspaceRoot: string;
  }>,
  project: { readonly key: string; readonly name: string; readonly repo: string },
  context: {
    readonly operable: ReadonlySet<string>;
    readonly environmentLabel: (environmentId: string) => string;
  },
): ForemanCandidates {
  const names = new Set(
    [project.key, project.name, project.repo.split("/").at(-1) ?? ""].map(norm).filter(Boolean),
  );
  const projectKey = (environmentId: string, id: string) => `${environmentId}/${id}`;
  const projectTitles = new Map(
    appProjects.map((candidate) => [
      projectKey(candidate.environmentId, candidate.id),
      candidate.title,
    ]),
  );
  const matching = new Set(
    appProjects
      .filter(
        (candidate) =>
          context.operable.has(candidate.environmentId) &&
          (names.has(norm(candidate.title)) ||
            names.has(norm(candidate.workspaceRoot.split(/[\\/]/).at(-1) ?? ""))),
      )
      .map((candidate) => projectKey(candidate.environmentId, candidate.id)),
  );
  const scope = matching.size > 0 ? "project" : "all";
  const rows = shells
    .filter(
      (shell) =>
        shell.archivedAt === null &&
        shell.deletedAt === null &&
        context.operable.has(shell.environmentId) &&
        (scope === "all" || matching.has(projectKey(shell.environmentId, shell.projectId))),
    )
    .map((shell) =>
      foremanThreadRow(shell, {
        projectName: projectTitles.get(projectKey(shell.environmentId, shell.projectId)) ?? "",
        environmentLabel: context.environmentLabel(shell.environmentId),
      }),
    )
    .toSorted((a, b) => b.updatedAt - a.updatedAt);
  return { scope, rows };
}

export type ForemanPick =
  | { readonly kind: "none" }
  | { readonly kind: "loading"; readonly thread: FactoryForemanThread }
  /** The thread was deleted, or this app no longer lists it. */
  | { readonly kind: "gone"; readonly thread: FactoryForemanThread }
  | {
      readonly kind: "archived";
      readonly thread: FactoryForemanThread;
      readonly row: ForemanThreadRow;
    }
  | {
      readonly kind: "ready";
      readonly thread: FactoryForemanThread;
      readonly row: ForemanThreadRow;
    };

/** What the saved pick is now: `loaded` is true once this app has read every thread list. */
export function resolveForemanPick(
  thread: FactoryForemanThread | undefined,
  shell: EnvironmentThreadShell | null,
  loaded: boolean,
  labels: ForemanThreadLabels,
): ForemanPick {
  if (thread === undefined) return { kind: "none" };
  if (shell === null || shell.deletedAt !== null) {
    return loaded ? { kind: "gone", thread } : { kind: "loading", thread };
  }
  const row = foremanThreadRow(shell, labels);
  return row.archived ? { kind: "archived", thread, row } : { kind: "ready", thread, row };
}

/** The text of the newest assistant message that has any, and when it was last written. */
export function latestAssistantReply(
  items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
): { readonly text: string; readonly at: number } | null {
  for (const { item } of items.toReversed()) {
    if (item.type !== "assistant_message") continue;
    const text = item.text.trim();
    if (text !== "") return { text, at: DateTime.toEpochMillis(item.updatedAt) };
  }
  return null;
}
