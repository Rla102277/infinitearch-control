import { describe, expect, it } from "vite-plus/test";

import {
  DETAIL_THREADS,
  parseAppProject,
  parseAppThread,
  parseWorktrees,
  readAppThreads,
  readWorktrees,
  runRow,
} from "./app-threads.ts";
import type { Run } from "./factory-status.ts";

const row = (extra: Record<string, unknown> = {}) => ({
  threadId: "thread:delegated-task:command%3Amcp%3Aa%3Adelegate-task%3Ab",
  projectId: "92fc969d-f5b0-469e-a4d5-ce8bf2b3d7be",
  title: "Job A",
  status: "running",
  providerInstanceId: "claudeAgent",
  model: "claude-sonnet-5-5",
  parentThreadId: "mcp:6223a6e8-62a1-4608-ab01-4114378b2340",
  relationshipToParent: "subagent",
  settled: false,
  createdAt: "2026-12-15T21:00:00.000Z",
  updatedAt: "2026-12-15T21:30:00.000Z",
  ...extra,
});

const answer =
  (stdout: string): Run =>
  async () => ({ ok: true, stdout });

describe("parseAppThread", () => {
  it("reads the ids this app gives, percent signs and colons included", () => {
    expect(parseAppThread(row())).toMatchObject({
      id: "thread:delegated-task:command%3Amcp%3Aa%3Adelegate-task%3Ab",
      parentId: "mcp:6223a6e8-62a1-4608-ab01-4114378b2340",
      relationship: "subagent",
      status: "running",
      createdAt: Date.parse("2026-12-15T21:00:00.000Z"),
    });
  });

  it.each([
    ["no id", { threadId: undefined }],
    ["an id with a space", { threadId: "thread one" }],
    ["an id with a path in it", { threadId: "../thread" }],
    ["an id that reads as a flag", { threadId: "--help" }],
    ["an id that starts with a dash", { threadId: "-thread" }],
    ["an id that is far too long", { threadId: "t".repeat(201) }],
    ["no project", { projectId: 7 }],
  ])("drops a row with %s", (_, extra) => {
    expect(parseAppThread(row(extra))).toBeUndefined();
  });

  it("drops a parent id it cannot trust and keeps the thread", () => {
    expect(parseAppThread(row({ parentThreadId: "a b" }))).toMatchObject({ parentId: null });
  });

  it("carries the detail only for a thread that was read in full", () => {
    expect(parseAppThread(row())).not.toHaveProperty("detail");
    expect(
      parseAppThread(
        row({
          branch: "t3/x",
          worktreePath: "/work/x",
          pendingRequestCount: 2,
          lastAssistantMessage: "Done.",
        }),
      )?.detail,
    ).toEqual({
      branch: "t3/x",
      worktreePath: "/work/x",
      pendingRequests: 2,
      lastAssistantMessage: "Done.",
    });
    expect(
      parseAppThread(row({ branch: null, worktreePath: null, lastAssistantMessage: "" }))?.detail,
    ).toEqual({ branch: null, worktreePath: null, pendingRequests: 0, lastAssistantMessage: null });
  });
});

describe("parseAppProject", () => {
  it("takes an absolute folder and nothing else", () => {
    expect(
      parseAppProject({ id: "p1", title: "T", workspaceRoot: "/Users/someone/Code/x" }),
    ).toEqual({ id: "p1", root: "/Users/someone/Code/x" });
    expect(parseAppProject({ id: "p1", workspaceRoot: "relative/folder" })).toBeUndefined();
    expect(parseAppProject({ id: "p1", workspaceRoot: "-C/evil" })).toBeUndefined();
  });
});

describe("parseWorktrees", () => {
  it("reads each checkout's path and branch, and skips bare and prunable ones", () => {
    const text = [
      "worktree /work/main\nHEAD aaaa\nbranch refs/heads/main",
      "worktree /work/feature\nHEAD bbbb\nbranch refs/heads/factory/feature",
      "worktree /work/detached\nHEAD cccc\ndetached",
      "worktree /work/bare.git\nbare",
      "worktree /work/gone\nHEAD dddd\nbranch refs/heads/old\nprunable gitdir file points to non-existent location",
      "worktree relative/path\nHEAD eeee",
    ].join("\n\n");
    expect(parseWorktrees(text)).toEqual([
      { path: "/work/main", name: "main", branch: "main" },
      { path: "/work/feature", name: "feature", branch: "factory/feature" },
      { path: "/work/detached", name: "detached", branch: null },
    ]);
  });
});

describe("readAppThreads", () => {
  it("asks for every project's threads with subagents and detail for the newest", async () => {
    const calls: Array<ReadonlyArray<string>> = [];
    await readAppThreads(async (program, args) => {
      calls.push([program, ...args]);
      return { ok: true, stdout: "[]" };
    });
    expect(calls).toEqual([
      [
        "app",
        "thread",
        "list",
        "--all-projects",
        "--subagents",
        `--detail=${DETAIL_THREADS}`,
        "--json",
      ],
    ]);
  });

  it("keeps the newest 200 and counts the rest", async () => {
    const rows = Array.from({ length: 230 }, (_, index) =>
      row({
        threadId: `thread-${index}`,
        updatedAt: `2026-12-15T21:${String(Math.floor(index / 60)).padStart(2, "0")}:${String(index % 60).padStart(2, "0")}.000Z`,
      }),
    );
    const reading = await readAppThreads(answer(JSON.stringify(rows)));
    expect(reading.ok && reading.value).toHaveLength(200);
    expect(reading.ok && reading.value[0]?.id).toBe("thread-229");
    expect(reading.omitted).toBe(30);
  });

  it("is unread, not empty, when the answer is no list", async () => {
    expect(await readAppThreads(answer('{"threads":[]}'))).toMatchObject({
      ok: false,
      errorCategory: "bad-output",
    });
    expect(await readAppThreads(answer("{"))).toMatchObject({
      ok: false,
      errorCategory: "bad-output",
    });
    expect(
      await readAppThreads(async () => ({ ok: false, errorCategory: "not-installed" })),
    ).toMatchObject({ ok: false, errorCategory: "not-installed" });
  });
});

describe("readWorktrees", () => {
  it("lists each folder once, with fixed arguments, and survives one folder failing", async () => {
    const calls: Array<ReadonlyArray<string>> = [];
    const reading = await readWorktrees(
      async (program, args) => {
        calls.push([program, ...args]);
        return args.includes("/work/b")
          ? { ok: false, errorCategory: "failed" }
          : { ok: true, stdout: "worktree /work/a\nHEAD aaaa\nbranch refs/heads/main\n" };
      },
      ["/work/a", "/work/b", "/work/a"],
    );
    expect(reading).toEqual({
      ok: true,
      value: [{ path: "/work/a", name: "a", branch: "main" }],
    });
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual([
      "git",
      "-c",
      "core.fsmonitor=false",
      "--no-optional-locks",
      "-C",
      "/work/a",
      "worktree",
      "list",
      "--porcelain",
    ]);
  });

  it("is a failure only when every folder failed", async () => {
    const reading = await readWorktrees(
      async () => ({ ok: false, errorCategory: "timeout" }),
      ["/work/a"],
    );
    expect(reading).toEqual({ ok: false, errorCategory: "timeout" });
    expect(await readWorktrees(async () => ({ ok: false, errorCategory: "timeout" }), [])).toEqual({
      ok: true,
      value: [],
    });
  });
});

describe("runRow", () => {
  it("names a workflow run by its workflow and title, with a hashed key", () => {
    const made = runRow({ runId: "run-internal-9", workflow: "bake-off", title: "Wave 3 panels" });
    expect(made).toMatchObject({ objective: "bake-off: Wave 3 panels", wave: 3 });
    expect(made.key).toMatch(/^[0-9a-f]{12}$/);
    expect(JSON.stringify(made)).not.toContain("run-internal-9");
  });
});
