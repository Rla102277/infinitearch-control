import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { describe, expect, it } from "vite-plus/test";

import { foremanCandidates, resolveForemanPick } from "./threads";

const shell = (
  id: string,
  overrides: Partial<EnvironmentThreadShell> = {},
): EnvironmentThreadShell =>
  ({
    environmentId: "env",
    id,
    projectId: "almanac",
    title: `Thread ${id}`,
    modelSelection: { instanceId: "provider", model: "synthetic-model" },
    runtime: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingBackgroundTasks: [],
    updatedAt: "2026-12-15T12:00:00.000Z",
    archivedAt: null,
    deletedAt: null,
    ...overrides,
  }) as unknown as EnvironmentThreadShell;

const project = {
  key: "synthetic-almanac",
  name: "Almanac",
  repo: "example-org/synthetic-almanac",
};
const appProjects = [
  { environmentId: "env", id: "almanac", title: "Almanac", workspaceRoot: "/work/almanac" },
  { environmentId: "env", id: "orchard", title: "Orchard", workspaceRoot: "/work/orchard" },
];

describe("Foreman threads", () => {
  it("lists the project's live threads newest first, or all of them when none match", () => {
    const shells = [
      shell("old", { updatedAt: "2026-12-15T10:00:00.000Z" }),
      shell("new"),
      shell("archived", { archivedAt: "2026-12-15T11:00:00.000Z" }),
      shell("elsewhere", { projectId: "orchard" as never, updatedAt: "2026-12-15T11:00:00.000Z" }),
    ];
    expect(foremanCandidates(shells, appProjects, project).map((row) => row.threadId)).toEqual([
      "new",
      "old",
    ]);
    expect(foremanCandidates(shells, [], project).map((row) => row.threadId)).toEqual([
      "new",
      "elsewhere",
      "old",
    ]);
  });

  it("tells a deleted, archived, loading and live pick apart", () => {
    const thread = { environmentId: "env", threadId: "new" };
    expect(resolveForemanPick(undefined, null, true).kind).toBe("none");
    expect(resolveForemanPick(thread, null, false).kind).toBe("loading");
    expect(resolveForemanPick(thread, null, true).kind).toBe("gone");
    expect(resolveForemanPick(thread, shell("new", { deletedAt: "x" }), true).kind).toBe("gone");
    expect(resolveForemanPick(thread, shell("new", { archivedAt: "x" }), true).kind).toBe(
      "archived",
    );
    expect(resolveForemanPick(thread, shell("new"), true).kind).toBe("ready");
  });
});
