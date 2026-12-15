// Plain Node code with no T3 or Effect import, so the web contract test can run it. Reads this
// app's own threads, projects, worktrees and workflow runs through its CLI and git, and turns them
// into the rows of the status document. A fact the app does not give stays absent, never guessed.
// oxlint-disable effecttsgo/node-builtin-import -- a workflow file runs outside the repo, with Node alone.
import * as NodePath from "node:path";

import {
  type ErrorCategory,
  type FactoryProject,
  instant,
  keyOf,
  orNull,
  projectOf,
  readRows,
  type Row,
  type Run,
  scrub,
  waveOf,
} from "./factory-status.ts";
import { deriveJobCrew, deriveJobSeat } from "./job-facts.ts";
import { workerFlag } from "./worker-health.ts";

const MAX_MESSAGE = 280;
const MAX_ROOTS = 12;
/** How many of the most recently updated threads are read in full: their worktree and last reply. */
export const DETAIL_THREADS = 12;
const MAX_THREADS = 200;
const MAX_WORKERS = 100;
const MAX_RUNS = 50;

/**
 * The app's own ids: letters, digits and the `:` `_` `.` `%` `-` that join them, never starting
 * with a dash, so an id can not be read as a flag if it is ever put in a command line.
 */
const APP_ID = /^[A-Za-z0-9:_.%][A-Za-z0-9:_.%-]{0,199}$/;
const ABSOLUTE_ROOT = /^\/[^\0\r\n]{1,500}$/;

type Reading<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly errorCategory: ErrorCategory };

export interface AppProject {
  readonly id: string;
  readonly root: string;
}

export interface AppThread {
  readonly id: string;
  readonly projectId: string;
  readonly parentId: string | null;
  readonly relationship: "fork" | "subagent" | null;
  readonly title: string;
  readonly status: string;
  readonly provider: string;
  readonly model: string;
  readonly waitingForInput: boolean;
  readonly blockedOnThreadWait: boolean;
  readonly settled: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
  /** Only the most recently updated threads carry this; the others have it "not collected". */
  readonly detail?: {
    readonly branch: string | null;
    readonly worktreePath: string | null;
    readonly pendingRequests: number;
    readonly lastAssistantMessage: string | null;
  };
}

export interface AppWorktree {
  readonly path: string;
  readonly name: string;
  readonly branch: string | null;
}

const text = (value: unknown, max: number) =>
  typeof value === "string" ? value.slice(0, max) : "";
const appId = (value: unknown) => (typeof value === "string" && APP_ID.test(value) ? value : null);

export const parseAppProject = (row: Row): AppProject | undefined => {
  const id = appId(row.id);
  const root = typeof row.workspaceRoot === "string" ? row.workspaceRoot : "";
  return id === null || !ABSOLUTE_ROOT.test(root) ? undefined : { id, root };
};

export const parseAppThread = (row: Row): AppThread | undefined => {
  const id = appId(row.threadId);
  const projectId = appId(row.projectId);
  if (id === null || projectId === null) return undefined;
  const relationship =
    row.relationshipToParent === "subagent" || row.relationshipToParent === "fork"
      ? row.relationshipToParent
      : null;
  const pending = Number(row.pendingRequestCount);
  const worktreePath = text(row.worktreePath, 500);
  const hasDetail = "worktreePath" in row || "lastAssistantMessage" in row;
  return {
    id,
    projectId,
    parentId: appId(row.parentThreadId),
    relationship,
    title: text(row.title, 400),
    status: text(row.status, 40),
    provider: text(row.providerInstanceId, 80),
    model: text(row.model, 120),
    waitingForInput: row.waitingForInput === true,
    blockedOnThreadWait: row.blockedOnThreadWait === true,
    settled: row.settled === true,
    createdAt: instant(row.createdAt),
    updatedAt: instant(row.updatedAt),
    ...(hasDetail
      ? {
          detail: {
            branch: orNull(text(row.branch, 200)),
            worktreePath: orNull(worktreePath),
            pendingRequests: Number.isSafeInteger(pending) && pending > 0 ? pending : 0,
            lastAssistantMessage: orNull(text(row.lastAssistantMessage, 2_000)),
          },
        }
      : {}),
  };
};

/** The records of `git worktree list --porcelain`: a path, then its branch unless it is detached. */
export const parseWorktrees = (stdout: string): ReadonlyArray<AppWorktree> =>
  stdout
    .split(/\r?\n\r?\n/)
    .flatMap((record) => {
      const lines = record.split(/\r?\n/);
      const path = lines.find((line) => line.startsWith("worktree "))?.slice("worktree ".length);
      if (path === undefined || !ABSOLUTE_ROOT.test(path)) return [];
      if (lines.includes("bare") || lines.some((line) => line.startsWith("prunable"))) return [];
      const ref = lines.find((line) => line.startsWith("branch "))?.slice("branch ".length);
      return [
        {
          path,
          name: NodePath.basename(path),
          branch: ref === undefined ? null : ref.replace(/^refs\/heads\//, ""),
        },
      ];
    })
    .slice(0, 50);

// Reading

export const readAppProjects = async (run: Run): Promise<Reading<ReadonlyArray<AppProject>>> => {
  const rows = await readRows(run, "app", ["project", "list", "--json"], (output) => output);
  if (!rows.ok) return rows;
  return { ok: true, value: rows.value.flatMap((row) => parseAppProject(row) ?? []) };
};

/**
 * Every thread of every project, subagents too. Rows that are not threads are dropped. The newest
 * `MAX_THREADS` are kept and `omitted` counts the rest.
 */
export const readAppThreads = async (
  run: Run,
): Promise<Reading<ReadonlyArray<AppThread>> & { readonly omitted: number }> => {
  const rows = await readRows(
    run,
    "app",
    ["thread", "list", "--all-projects", "--subagents", `--detail=${DETAIL_THREADS}`, "--json"],
    (output) => output,
  );
  if (!rows.ok) return { ...rows, omitted: 0 };
  const threads = rows.value
    .flatMap((row) => parseAppThread(row) ?? [])
    .toSorted((a, b) => b.updatedAt - a.updatedAt);
  return {
    ok: true,
    value: threads.slice(0, MAX_THREADS),
    omitted: Math.max(0, threads.length - MAX_THREADS),
  };
};

export const readAppRuns = (run: Run): Promise<Reading<ReadonlyArray<Row>>> =>
  readRows(run, "app", ["workflow", "list", `--limit=${MAX_RUNS}`, "--json"], (output) => output);

/** The checkouts of each project folder, one failed folder leaving the others. */
export const readWorktrees = async (
  run: Run,
  roots: ReadonlyArray<string>,
): Promise<Reading<ReadonlyArray<AppWorktree>>> => {
  const wanted = [...new Set(roots)].slice(0, MAX_ROOTS);
  const found = await Promise.all(
    wanted.map(async (root) => {
      const output = await run("git", [
        "-c",
        "core.fsmonitor=false",
        "--no-optional-locks",
        "-C",
        root,
        "worktree",
        "list",
        "--porcelain",
      ]);
      return output.ok ? ({ ok: true, value: parseWorktrees(output.stdout) } as const) : output;
    }),
  );
  const worktrees = found.flatMap((reading) => (reading.ok ? reading.value : []));
  const failure = found.find((reading) => !reading.ok);
  if (wanted.length > 0 && worktrees.length === 0 && failure !== undefined && !failure.ok) {
    return failure;
  }
  return { ok: true, value: worktrees };
};

// Rows

export interface RowContext {
  readonly projects: ReadonlyMap<string, AppProject>;
  readonly known: ReadonlyArray<FactoryProject>;
  readonly worktrees: ReadonlyMap<string, AppWorktree>;
}

const ACTIVE = ["preparing", "queued", "starting", "running"];
const ENDED_BAD = ["failed"];
const STOPPED = ["cancelled", "interrupted", "rolled_back"];

const needsAnAnswer = (thread: AppThread) =>
  thread.waitingForInput || (thread.detail?.pendingRequests ?? 0) > 0;

/** The last folder of a path, once a home folder is gone from it. A bare home folder names nothing. */
const folderName = (path: string) => {
  const name = NodePath.basename(scrub(path, 1_000));
  return name === "~" || name === "" ? null : name;
};

/** Where a thread runs: its project's key, its checkout's name and branch. */
const placeOf = (thread: AppThread, context: RowContext) => {
  const root = context.projects.get(thread.projectId)?.root;
  const rootName = root === undefined ? null : folderName(root);
  const project = rootName === null ? null : projectOf(rootName, context.known);
  const path = thread.detail?.worktreePath ?? null;
  const listed = path === null ? undefined : context.worktrees.get(path);
  // A thread with no worktree runs in the project folder itself. Unread threads say nothing.
  const folder = path === null ? (thread.detail === undefined ? null : rootName) : folderName(path);
  const branch = scrub(thread.detail?.branch ?? listed?.branch ?? "", 80);
  return {
    project,
    worktree: folder === null ? null : orNull(scrub(listed?.name ?? folder, 60)),
    ...(branch === "" ? {} : { branch }),
  };
};

const agentState = (thread: AppThread): "working" | "blocked" | "waiting" | "done" => {
  if (needsAnAnswer(thread)) return "blocked";
  // A run that waits on its own delegates, or on a tool, is not waiting for a person.
  if (thread.blockedOnThreadWait || thread.status === "waiting") return "waiting";
  if (ACTIVE.includes(thread.status)) return "working";
  if (thread.settled || ENDED_BAD.includes(thread.status) || STOPPED.includes(thread.status)) {
    return "done";
  }
  // A finished reply that no one has put away is waiting for its person.
  return "waiting";
};

export const agentRow = (thread: AppThread, context: RowContext) => {
  const place = placeOf(thread, context);
  const model = scrub(thread.model, 80);
  return {
    key: keyOf(thread.id),
    kind: "chat" as const,
    crew: deriveJobCrew(thread.provider, thread.model),
    ...(model === "" ? {} : { model }),
    state: agentState(thread),
    project: place.project,
    worktree: place.worktree,
    title: scrub(thread.title, 120),
    lastAssistantMessage: orNull(scrub(thread.detail?.lastAssistantMessage, MAX_MESSAGE)),
    updatedAt: thread.updatedAt,
    ...(thread.parentId === null ? {} : { parentKey: keyOf(thread.parentId) }),
  };
};

const workerStage = (thread: AppThread) => {
  if (ENDED_BAD.includes(thread.status)) return "failed";
  if (STOPPED.includes(thread.status)) return "stopped";
  if (needsAnAnswer(thread)) return "needs-you";
  if (thread.status === "queued" || thread.status === "preparing") return "queued";
  if (ACTIVE.includes(thread.status) || thread.status === "waiting") return "building";
  if (thread.status === "completed" || thread.settled) return "done";
  return "unknown";
};

/** Subagent threads are the workers: what a thread delegated, with its own state and checkout. */
export const isWorker = (thread: AppThread) => thread.relationship === "subagent";

export const workerRow = (thread: AppThread, context: RowContext, now: number) => {
  const place = placeOf(thread, context);
  const stage = workerStage(thread);
  const liveness = ACTIVE.includes(thread.status) ? ("live" as const) : ("unknown" as const);
  const seat = deriveJobSeat(thread.title);
  const message = scrub(thread.detail?.lastAssistantMessage, MAX_MESSAGE);
  return {
    key: keyOf(thread.id),
    state: scrub(thread.status, 40),
    stage,
    liveness,
    flag: workerFlag(stage, liveness, undefined, thread.updatedAt, now),
    attention: needsAnAnswer(thread) ? ["answer"] : [],
    project: place.project,
    worktree: place.worktree,
    ...(place.branch === undefined ? {} : { branch: place.branch }),
    crew: deriveJobCrew(thread.provider, thread.model),
    model: orNull(scrub(thread.model, 80)),
    ...(thread.parentId === null ? {} : { runKey: keyOf(thread.parentId) }),
    ...(seat === null ? {} : { seat }),
    ...(thread.createdAt === 0 ? {} : { startedAt: thread.createdAt }),
    ...(thread.updatedAt === 0 ? {} : { updatedAt: thread.updatedAt }),
    ...(message === "" ? {} : { lastMessage: message }),
  };
};

export const workerRows = (threads: ReadonlyArray<AppThread>, context: RowContext, now: number) => {
  const workers = threads.filter(isWorker);
  return {
    rows: workers.slice(0, MAX_WORKERS).map((thread) => workerRow(thread, context, now)),
    omitted: Math.max(0, workers.length - MAX_WORKERS),
  };
};

/**
 * The run a delegated worker belongs to is the thread that delegated it, named by that thread's
 * title. One row for each parent that has workers, so the Jobs panel can say which run and wave.
 */
export const delegatedRunRows = (threads: ReadonlyArray<AppThread>) => {
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  const rows = new Map<string, { key: string; objective: string; wave: number | null }>();
  for (const worker of threads.filter(isWorker)) {
    const parent = worker.parentId === null ? undefined : byId.get(worker.parentId);
    if (parent === undefined || rows.has(parent.id)) continue;
    rows.set(parent.id, {
      key: keyOf(parent.id),
      objective: scrub(parent.title, 160),
      wave: waveOf(parent.title) ?? waveOf(worker.title),
    });
  }
  return [...rows.values()].slice(0, MAX_WORKERS);
};

/** A workflow run, named by its workflow and title. */
export const runRow = (row: Row) => {
  const objective = scrub(
    [text(row.workflow, 80), text(row.title, 200)].filter((part) => part !== "").join(": "),
    160,
  );
  return { key: keyOf(row.runId), objective, wave: waveOf(row.title) };
};
