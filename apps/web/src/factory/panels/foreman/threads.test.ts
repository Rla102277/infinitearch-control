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

const context = {
  operable: new Set(["env"]),
  environmentLabel: (id: string) => `Label ${id}`,
};
const labels = { projectName: "Almanac", environmentLabel: "Label env" };

describe("Foreman threads", () => {
  it("lists the project's live threads newest first with project and environment names", () => {
    const shells = [
      shell("old", { updatedAt: "2026-12-15T10:00:00.000Z" }),
      shell("new"),
      shell("archived", { archivedAt: "2026-12-15T11:00:00.000Z" }),
      shell("deleted", { deletedAt: "2026-12-15T11:00:00.000Z" }),
      shell("elsewhere", { projectId: "orchard" as never, updatedAt: "2026-12-15T11:00:00.000Z" }),
    ];
    const { scope, rows } = foremanCandidates(shells, appProjects, project, context);
    expect(scope).toBe("project");
    expect(rows.map((row) => row.threadId)).toEqual(["new", "old"]);
    expect(rows[0]).toMatchObject({ projectName: "Almanac", environmentLabel: "Label env" });
  });

  it("never lists a thread of an environment the caller cannot operate", () => {
    const shells = [shell("new"), shell("other", { environmentId: "locked" as never })];
    const rows = foremanCandidates(shells, [], project, context).rows;
    expect(rows.map((row) => row.threadId)).toEqual(["new"]);
  });

  it("says so when no app project matches, instead of quietly widening the list", () => {
    const shells = [shell("a", { projectId: "orchard" as never }), shell("b")];
    const unmatched = { key: "other-key", name: "Other", repo: "example-org/other" };
    const found = foremanCandidates(shells, appProjects, unmatched, context);
    expect(found.scope).toBe("all");
    expect(found.rows).toHaveLength(2);
  });

  it("tells a deleted, archived, loading and live pick apart", () => {
    const thread = { environmentId: "env" as never, threadId: "new" as never };
    expect(resolveForemanPick(undefined, null, true, labels).kind).toBe("none");
    expect(resolveForemanPick(thread, null, false, labels).kind).toBe("loading");
    expect(resolveForemanPick(thread, null, true, labels).kind).toBe("gone");
    expect(resolveForemanPick(thread, shell("new", { deletedAt: "x" }), true, labels).kind).toBe(
      "gone",
    );
    expect(resolveForemanPick(thread, shell("new", { archivedAt: "x" }), true, labels).kind).toBe(
      "archived",
    );
    expect(resolveForemanPick(thread, shell("new"), true, labels).kind).toBe("ready");
  });
});
