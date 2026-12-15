// oxlint-disable effecttsgo/node-builtin-import -- reads committed fixtures and writes to a temp folder.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as Result from "effect/Result";
import { afterEach, describe, expect, it } from "vite-plus/test";

import type {
  AppProject,
  AppThread,
  AppWorktree,
} from "../../../../factory/workflows/lib/app-threads";
import {
  buildStatus,
  collectStatus,
  keyOf,
  MAX_STATUS_BYTES,
  parseFactoryConfig,
  readPullRequests,
  scrub,
  type RawPullRequest,
  type Run,
  type StatusInput,
} from "../../../../factory/workflows/lib/factory-status";
import { decodeFactoryStatus, type FactoryStatus } from "./types";

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const iso = (at: number) => new Date(at).toISOString();

const fixturesDirectory = NodePath.join(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "fixtures",
);

const decoded = (value: unknown): FactoryStatus =>
  Result.getOrThrowWith(
    decodeFactoryStatus(JSON.stringify(value)),
    (paths) => new Error(`does not fit the contract at: ${paths.join(", ")}`),
  );

const project = {
  key: "synthetic-almanac",
  name: "Synthetic Almanac",
  repo: "example-org/almanac",
};

const pullRequest = (number: number, extra: Partial<RawPullRequest> = {}): RawPullRequest => ({
  number,
  title: `Synthetic change ${number}`,
  state: "OPEN",
  isDraft: false,
  createdAt: iso(NOW - DAY),
  mergedAt: null,
  headRefName: `factory/wave2-change-${number}`,
  ...extra,
});

const FOREMAN_ID = "thread-foreman-1";
const WREN = "/Users/someone/.infinitearch-factory/worktrees/almanac/wren";
const appProject: AppProject = { id: "project-internal-1", root: "/Users/someone/Code/almanac" };

/** One thread of this app, as `thread list --detail` reports it. */
const thread = (extra: Partial<AppThread> = {}): AppThread => ({
  id: FOREMAN_ID,
  projectId: appProject.id,
  parentId: null,
  relationship: null,
  title: "Synthetic foreman",
  status: "running",
  provider: "claudeAgent",
  model: "claude-opus-5-5",
  waitingForInput: false,
  blockedOnThreadWait: false,
  settled: false,
  createdAt: NOW - DAY,
  updatedAt: NOW - MINUTE,
  detail: {
    branch: "factory/wave2-wren",
    worktreePath: WREN,
    pendingRequests: 0,
    lastAssistantMessage: "All quiet.",
  },
  ...extra,
});

/** A subagent of the foreman: a delegated thread, which is what a worker is. */
const worker = (extra: Partial<AppThread> = {}): AppThread =>
  thread({
    id: "thread-worker-1",
    parentId: FOREMAN_ID,
    relationship: "subagent",
    title: "Senior 1: wren",
    ...extra,
  });

const worktree = (extra: Partial<AppWorktree> = {}): AppWorktree => ({
  path: WREN,
  name: "wren",
  branch: "factory/wave2-wren",
  ...extra,
});

const temporary: Array<string> = [];
const temporaryHome = () => {
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "factory-status-"));
  temporary.push(home);
  return home;
};
afterEach(() => {
  for (const home of temporary.splice(0)) NodeFS.rmSync(home, { recursive: true, force: true });
});

const reading = <A>(value: A) => ({ ok: true as const, value });

const input = {
  now: NOW,
  mac: "Synthetic Mac",
  projects: reading([project]),
  threads: reading([thread(), worker()]),
  appProjects: reading([appProject]),
  worktrees: reading([worktree()]),
  runs: reading([{ runId: "run-internal-1", workflow: "bake-off", title: "Wave 2 panels" }]),
  crews: {
    source: { ok: true, at: NOW, errorCategory: null },
    from: "probe" as const,
    rows: [],
  },
  pullRequests: new Map([[project.key, reading([pullRequest(1)])]]),
};

describe("committed fixtures", () => {
  it("are synthetic, fit the contract and reach every checklist section", () => {
    const files = NodeFS.readdirSync(fixturesDirectory);
    expect(files).toContain("factory-status.synthetic.json");
    for (const file of files) {
      expect(file).toMatch(/\.synthetic\.json$/);
      const text = NodeFS.readFileSync(NodePath.join(fixturesDirectory, file), "utf8");
      const status = decoded(JSON.parse(text));
      expect(status.synthetic).toBe(true);
      expect(status.mac.label).toMatch(/^Synthetic /);
      for (const { key, repo } of status.projects) {
        expect(key).toMatch(/^synthetic-/);
        expect(repo).toMatch(/^example-org\//);
      }
      const sections = {
        foremen: status.foremen,
        workers: status.workers,
        crews: status.crews,
        seats: status.seats,
        routing: status.workers.filter((row) => row.routing && row.rounds?.length),
        gates: status.projects.flatMap((row) => row.pullRequests.filter((pr) => pr.gates)),
        mergeQueue: status.mergeQueue?.entries,
        needsYou: status.needsYou,
        bakeOffs: status.bakeOffs,
        specs: status.specs,
        links: status.projects.filter((row) => row.links),
        macs: status.macs,
        failed: status.workers.filter((row) => row.flag === "failed"),
        exited: status.workers.filter((row) => row.flag === "exited"),
        unverifiable: status.workers.filter((row) => row.flag === "unverifiable"),
        stalled: status.workers.filter((row) => row.flag === "stalled"),
      };
      const empty = Object.entries(sections).filter(([, rows]) => !rows?.length);
      expect(empty.map(([name]) => name)).toEqual([]);
    }
  });
});

describe("decodeFactoryStatus", () => {
  it("names only where a document is wrong, never what it holds", () => {
    const status = buildStatus(input);
    const bad = { ...status, agents: [{ ...status.agents[0], state: "private-value" }] };
    const result = decodeFactoryStatus(JSON.stringify(bad));
    expect(Result.isFailure(result) && result.failure).toEqual(["agents.0.state"]);
    expect(JSON.stringify(decodeFactoryStatus('{"private-value'))).not.toContain("private-value");
  });

  it("refuses a document from another contract version", () => {
    const result = decodeFactoryStatus(JSON.stringify({ ...buildStatus(input), schemaVersion: 2 }));
    expect(Result.isFailure(result) && result.failure).toEqual(["schemaVersion"]);
  });

  it("refuses a time that no date can hold", () => {
    const status = { ...buildStatus(input), capturedAt: 8_640_000_000_000_001 };
    const result = decodeFactoryStatus(JSON.stringify(status));
    expect(Result.isFailure(result) && result.failure).toEqual(["capturedAt"]);
  });

  it.each(["javascript:alert(1)", "http://example.org", "//example.org", "https://"])(
    "refuses the link %j wherever the page could open it",
    (url) => {
      const shots = { w1440: url, w768: url, w390: url };
      const status = buildStatus(input);
      const result = decodeFactoryStatus(
        JSON.stringify({
          ...status,
          projects: [{ ...status.projects[0], links: { guide: url, board: url, spec: url } }],
          needsYou: [
            { key: "k", kind: "top-up", title: "T", project: null, since: NOW, choices: [], url },
          ],
          bakeOffs: [
            {
              key: "k",
              project: "p",
              title: "T",
              briefUrl: url,
              builds: { done: 0, total: 0 },
              judged: 0,
              pairs: [{ direction: "d", a: shots, b: shots, pick: null }],
              overallPick: null,
              revealedKey: null,
            },
          ],
        }),
      );
      expect(Result.isFailure(result) && result.failure).toHaveLength(11);
    },
  );
});

describe("buildStatus", () => {
  const parityMac = (label: string, extra: Record<string, unknown> = {}) => ({
    label,
    snapshotAt: NOW,
    kitCommit: null,
    installDone: true,
    installVersion: "1.2.3",
    crewsSignedIn: [],
    errorCategories: {
      kitCommit: null,
      installDone: null,
      installVersion: null,
      crewsSignedIn: null,
    },
    ...extra,
  });

  it("caps Mac rows and accounts for any rows removed by the byte limit", () => {
    const status = buildStatus({
      ...input,
      macs: Array.from({ length: 12 }, (_, index) => parityMac(`Synthetic Mac ${index}`)),
    });

    expect(status.macs).toHaveLength(3);
    expect(status.omitted.macs).toBe(9);
    expect(Buffer.byteLength(JSON.stringify(status))).toBeLessThanOrEqual(MAX_STATUS_BYTES);
  });

  it("trims an oversized Mac row to keep the whole document within 64 KB", () => {
    const status = buildStatus({
      ...input,
      macs: [parityMac("Synthetic Mac", { kitCommit: "a".repeat(MAX_STATUS_BYTES) })],
    });

    expect(status.macs).toHaveLength(0);
    expect(status.omitted.macs).toBe(1);
    expect(Buffer.byteLength(JSON.stringify(status))).toBeLessThanOrEqual(MAX_STATUS_BYTES);
  });

  it("accepts independent parity source failures on a Mac entry", () => {
    const mac = {
      label: "Synthetic Mac",
      snapshotAt: NOW,
      kitCommit: null,
      installDone: null,
      installVersion: null,
      crewsSignedIn: null,
      errorCategories: {
        kitCommit: "not-installed",
        installDone: "failed",
        installVersion: "failed",
        crewsSignedIn: "timeout",
      },
    } as const;
    const status = decoded(buildStatus({ ...input, macs: [mac] }));
    expect(status.macs).toEqual([mac]);
  });

  it("drops project ids and folders and scrubs secrets from every text it keeps", () => {
    const secret = ["ghp", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"].join("_");
    const status = buildStatus({
      ...input,
      threads: reading([
        thread({
          title: `t ${secret}`,
          detail: {
            branch: secret,
            worktreePath: `/Users/someone/${secret}`,
            pendingRequests: 0,
            lastAssistantMessage: `said ${secret}`,
          },
        }),
        worker({ status: `x ${secret}` }),
      ]),
      worktrees: reading([worktree({ name: `w ${secret}`, branch: secret })]),
      runs: reading([{ runId: "run-internal-1", workflow: "w", title: `o ${secret}` }]),
      crews: {
        source: { ok: true, at: NOW, errorCategory: null },
        from: "probe",
        rows: [{ id: "codex", crew: `Codex ${secret}`, status: "capped", detail: `d ${secret}` }],
      },
      pullRequests: new Map([
        [project.key, reading([pullRequest(1, { title: secret, headRefName: `b/${secret}` })])],
      ]),
    });
    const text = JSON.stringify(decoded(status));
    expect(text).not.toContain(secret.slice(0, 12));
    expect(text).not.toMatch(/project-internal|run-internal|Users|someone|worktrees/);
  });

  it("holds only hashed keys: no thread id, worktree path or home folder is in the document", () => {
    const status = buildStatus({
      ...input,
      threads: reading([
        thread(),
        worker(),
        worker({ id: "thread:delegated-task:command%3Amcp%3Aa" }),
      ]),
      worktrees: reading([worktree()]),
    });
    const text = JSON.stringify(decoded(status));
    for (const raw of [
      FOREMAN_ID,
      "thread-worker-1",
      "delegated-task",
      appProject.id,
      WREN,
      appProject.root,
      "/Users",
      "someone",
    ]) {
      expect(text).not.toContain(raw);
    }
    for (const row of [...status.agents, ...status.workers]) {
      expect(row.key).toMatch(/^[0-9a-f]{12}$/);
    }
    expect(status.agents[0]).not.toHaveProperty("threadId");
  });

  it("leaves out a pull request whose number the page could not show", () => {
    const odd = [pullRequest(-1), pullRequest(1.5), pullRequest(Number.NaN), pullRequest(7)];
    const status = buildStatus({ ...input, pullRequests: new Map([[project.key, reading(odd)]]) });
    expect(decoded(status).projects[0]?.pullRequests.map((row) => row.number)).toEqual([7]);
  });

  it("scrubs crews from the probe and from the last document alike", () => {
    const secret = ["ghp", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"].join("_");
    const row = {
      id: `i ${secret}`,
      crew: `c ${secret}`,
      name: `n ${secret}`,
      status: "capped",
      state: `s ${secret}`,
      detail: `d ${secret}`,
      checkedAt: NOW,
      resetsAt: null,
    };
    for (const from of ["probe", "document"] as const) {
      const status = buildStatus({ ...input, crews: { ...input.crews, from, rows: [row] } });
      expect(decoded(status).crews).toHaveLength(1);
      expect(JSON.stringify(status)).not.toContain(secret.slice(0, 12));
    }
  });

  describe("agents", () => {
    const stateOf = (extra: Partial<AppThread>) =>
      decoded(buildStatus({ ...input, threads: reading([thread(extra)]) })).agents[0]?.state;

    it.each([
      ["a run in progress", { status: "running" }, "working"],
      ["a run that waits to start", { status: "queued" }, "working"],
      ["a question for the person", { status: "running", waitingForInput: true }, "blocked"],
      [
        "an answer waiting in the thread",
        { detail: { ...thread().detail!, pendingRequests: 1 } },
        "blocked",
      ],
      [
        "a run that waits on its own delegates",
        { status: "waiting", blockedOnThreadWait: true },
        "waiting",
      ],
      ["a finished reply nobody put away", { status: "completed" }, "waiting"],
      ["a finished reply put away", { status: "completed", settled: true }, "done"],
      ["a failed run", { status: "failed" }, "done"],
      ["a cancelled run", { status: "cancelled" }, "done"],
    ])("reads %s as %s", (_, extra, state) => {
      expect(stateOf(extra)).toBe(state);
    });

    it("links a delegated thread to the one that delegated it, by key", () => {
      const rows = decoded(buildStatus(input)).agents;
      const lead = rows.find((row) => row.key === keyOf(FOREMAN_ID));
      const child = rows.find((row) => row.key === keyOf("thread-worker-1"));
      expect(child?.parentKey).toBe(lead?.key);
      expect(lead).not.toHaveProperty("parentKey");
    });

    it("takes the crew, model, project and checkout from the thread and its folder", () => {
      expect(decoded(buildStatus(input)).agents[0]).toMatchObject({
        kind: "chat",
        crew: "claude",
        model: "claude-opus-5-5",
        project: project.key,
        worktree: "wren",
        title: "Synthetic foreman",
        lastAssistantMessage: "All quiet.",
        updatedAt: NOW - MINUTE,
      });
    });

    it("says nothing of the checkout or last reply of a thread that was not read in full", () => {
      const { detail: _, ...unread } = thread();
      const row = decoded(buildStatus({ ...input, threads: reading([unread]) })).agents[0];
      expect(row).toMatchObject({
        project: project.key,
        worktree: null,
        lastAssistantMessage: null,
      });
    });
  });

  describe("workers", () => {
    const rowFor = (raw: AppThread, extra: Partial<StatusInput> = {}) =>
      decoded(buildStatus({ ...input, ...extra, threads: reading([thread(), raw]) })).workers[0];

    it("takes only subagent threads as workers", () => {
      const status = decoded(
        buildStatus({
          ...input,
          threads: reading([
            thread(),
            worker({ id: "thread-a" }),
            thread({ id: "thread-fork", parentId: FOREMAN_ID, relationship: "fork" }),
          ]),
        }),
      );
      expect(status.agents).toHaveLength(3);
      expect(status.workers).toHaveLength(1);
    });

    it.each([
      ["running and heard from a moment ago", worker(), "building", null],
      [
        "running and quiet for just under 30 minutes",
        worker({ updatedAt: NOW - 30 * MINUTE + 1 }),
        "building",
        null,
      ],
      [
        "running and quiet for 30 minutes",
        worker({ updatedAt: NOW - 30 * MINUTE }),
        "building",
        "stalled",
      ],
      ["queued", worker({ status: "queued" }), "queued", null],
      ["waiting on its own tool or delegates", worker({ status: "waiting" }), "building", null],
      ["asking the person a question", worker({ waitingForInput: true }), "needs-you", null],
      ["done", worker({ status: "completed", settled: true, updatedAt: NOW - DAY }), "done", null],
      ["done but not put away", worker({ status: "completed" }), "done", null],
      ["stopped", worker({ status: "cancelled", updatedAt: NOW - DAY }), "stopped", null],
      ["interrupted", worker({ status: "interrupted" }), "stopped", null],
      ["failed", worker({ status: "failed", updatedAt: NOW - DAY }), "failed", "failed"],
      ["idle, never started", worker({ status: "idle" }), "unknown", null],
    ])("is %s: %s, flagged %s", (_, raw, stage, flag) => {
      expect(rowFor(raw)).toMatchObject({ stage, flag });
    });

    it("is live only while a run is in progress", () => {
      expect(rowFor(worker())?.liveness).toBe("live");
      expect(rowFor(worker({ status: "completed" }))?.liveness).toBe("unknown");
    });

    it("carries the model, crew, seat, times and last reply of the thread", () => {
      const row = rowFor(worker({ updatedAt: NOW - 2 * MINUTE }));
      expect(row).toMatchObject({
        state: "running",
        stage: "building",
        crew: "claude",
        model: "claude-opus-5-5",
        seat: "Senior 1",
        startedAt: NOW - DAY,
        updatedAt: NOW - 2 * MINUTE,
        lastMessage: "All quiet.",
      });
    });

    it("belongs to the run of the thread that delegated it, which the runs list names", () => {
      const lead = thread({ title: "Wave 3 foreman" });
      const status = decoded(buildStatus({ ...input, threads: reading([lead, worker()]) }));
      const run = status.runs.find(({ key }) => key === keyOf(FOREMAN_ID));
      expect(status.workers[0]?.runKey).toBe(keyOf(FOREMAN_ID));
      expect(run).toEqual({ key: keyOf(FOREMAN_ID), objective: "Wave 3 foreman", wave: 3 });
    });

    it("takes the wave from the delegated thread when its parent names none", () => {
      const status = decoded(
        buildStatus({ ...input, threads: reading([thread(), worker({ title: "Wave 2 wren" })]) }),
      );
      expect(status.runs.filter(({ key }) => key === keyOf(FOREMAN_ID))).toEqual([
        { key: keyOf(FOREMAN_ID), objective: "Synthetic foreman", wave: 2 },
      ]);
    });

    it("resolves every worker's run even when 50 workflow runs are listed", () => {
      const runs = Array.from({ length: 50 }, (_, index) => ({
        runId: `run-internal-${index}`,
        workflow: "bake-off",
        title: `Wave ${index % 9} panels`,
      }));
      const leads = Array.from({ length: 5 }, (_, index) =>
        thread({ id: `thread-lead-${index}`, title: `Lead ${index}` }),
      );
      const children = leads.map((lead, index) =>
        worker({ id: `thread-child-${index}`, parentId: lead.id }),
      );
      const status = decoded(
        buildStatus({ ...input, runs: reading(runs), threads: reading([...leads, ...children]) }),
      );
      expect(status.workers).toHaveLength(5);
      for (const row of status.workers) {
        expect(status.runs.some(({ key }) => key === row.runKey)).toBe(true);
      }
      expect(status.runs).toHaveLength(55);
    });

    it("names no run for a worker whose parent was cut from the list", () => {
      const status = decoded(buildStatus({ ...input, threads: reading([worker()]) }));
      expect(status.workers[0]?.runKey).toBe(keyOf(FOREMAN_ID));
      expect(status.runs.some(({ key }) => key === keyOf(FOREMAN_ID))).toBe(false);
    });

    it("keeps open workers ahead of finished failures for size cuts", () => {
      const status = buildStatus({
        ...input,
        threads: reading([worker({ status: "failed" }), worker({ id: "synthetic-open-worker" })]),
      });
      expect(decoded(status).workers.map(({ stage }) => stage)).toEqual(["building", "failed"]);
    });

    it("orders done and stopped rows before failed rows for size cuts", () => {
      const status = buildStatus({
        ...input,
        threads: reading([
          worker({ status: "completed", id: "synthetic-done" }),
          worker({ status: "cancelled", id: "synthetic-stopped" }),
          worker({ status: "failed", id: "synthetic-failed" }),
          worker({ id: "synthetic-open" }),
        ]),
      });
      expect(decoded(status).workers.map(({ stage }) => stage)).toEqual([
        "building",
        "failed",
        "done",
        "stopped",
      ]);
    });

    it("names the checkout as its agent does, and its branch", () => {
      const status = decoded(buildStatus(input));
      expect(status.workers[0]).toMatchObject({
        project: project.key,
        worktree: "wren",
        branch: "factory/wave2-wren",
      });
      expect(status.workers[0]?.worktree).toBe(status.agents[0]?.worktree);
      expect(status.workers[0]?.project).toBe(status.agents[0]?.project);
    });

    it("takes the branch from the checkout list when the thread has none", () => {
      const noBranch = worker({ detail: { ...worker().detail!, branch: null } });
      expect(rowFor(noBranch)).toMatchObject({ branch: "factory/wave2-wren" });
      expect(rowFor(noBranch, { worktrees: reading([]) })).not.toHaveProperty("branch");
      const unread = { ok: false, errorCategory: "failed" } as const;
      expect(rowFor(noBranch, { worktrees: unread })).toMatchObject({ worktree: "wren" });
    });

    it("takes the project folder itself for a thread in the main checkout", () => {
      const main = worker({ detail: { ...worker().detail!, worktreePath: null, branch: "main" } });
      expect(rowFor(main)).toMatchObject({
        project: project.key,
        worktree: "almanac",
        branch: "main",
      });
    });

    it("names no one's home folder", () => {
      const home = { ...appProject, root: "/Users/someone" };
      const row = rowFor(
        worker({ detail: { ...worker().detail!, worktreePath: null, branch: null } }),
        { appProjects: reading([home]) },
      );
      expect(row).toMatchObject({ project: null, worktree: null });
    });
  });

  it("keeps open pull requests and those merged in the last 14 days", () => {
    const merged = (number: number, at: number) =>
      pullRequest(number, { state: "MERGED", mergedAt: iso(at) });
    const status = decoded(
      buildStatus({
        ...input,
        pullRequests: new Map([
          [
            project.key,
            reading([
              pullRequest(1),
              merged(2, NOW - DAY),
              merged(3, NOW - 15 * DAY),
              pullRequest(4, { state: "CLOSED" }),
            ]),
          ],
        ]),
      }),
    );
    expect(status.projects[0]?.pullRequests.map((row) => row.number)).toEqual([1, 2]);
    expect(status.projects[0]?.mergesByDay).toHaveLength(14);
    expect(status.projects[0]?.mergesByDay.reduce((sum, row) => sum + row.count, 0)).toBe(1);
    expect(status.projects[0]?.mergesByDay.map((row) => row.count).at(-2)).toBe(1);
    expect(status.projects[0]?.pullRequests[0]?.wave).toBe(2);
  });

  it("fills exactly 14 local merge buckets and excludes the 15th day", () => {
    const merged = (number: number, at: number) =>
      pullRequest(number, { state: "MERGED", mergedAt: iso(at) });
    const status = decoded(
      buildStatus({
        ...input,
        pullRequests: new Map([
          [
            project.key,
            reading([merged(2, NOW), merged(3, NOW - 13 * DAY), merged(4, NOW - 14 * DAY)]),
          ],
        ]),
      }),
    );
    const buckets = status.projects[0]?.mergesByDay ?? [];
    expect(buckets).toHaveLength(14);
    expect(status.projects[0]?.pullRequests.map((row) => row.number)).toEqual([2, 3]);
    expect(buckets.map((row) => row.count)).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
  });

  it("stays within the size limit and says how much it left out", () => {
    const many = <A>(count: number, make: (index: number) => A) =>
      Array.from({ length: count }, (_, index) => make(index));
    const message = "\u{1F3DB} word ".repeat(100);
    const status = buildStatus({
      ...input,
      threads: reading([
        thread({ title: "Synthetic foreman" }),
        ...many(400, (index) =>
          thread({
            id: `s${index}`,
            status: "completed",
            settled: true,
            detail: { ...thread().detail!, lastAssistantMessage: message },
          }),
        ),
        ...many(500, (index) => worker({ id: `d${index}` })),
      ]),
      pullRequests: new Map([[project.key, reading(many(900, (index) => pullRequest(index + 1)))]]),
    });
    expect(Buffer.byteLength(JSON.stringify(status))).toBeLessThanOrEqual(MAX_STATUS_BYTES);
    expect(decoded(status).agents[0]?.state).toBe("working");
    // Workers are also agents: the 500 appear in both lists.
    expect(status.agents.length + status.omitted.agents).toBe(901);
    expect(status.workers.length + status.omitted.workers).toBe(500);
    expect(status.projects[0]!.pullRequests.length + status.omitted.pullRequests).toBe(900);
  });
});

describe("scrub", () => {
  it.each([
    ["Bearer abc.def-ghi", "Bearer"],
    ["api_key = hunter2hunter2", "hunter2"],
    ["MY_TOKEN:            hunter2", "hunter2"],
    ["token\u001b[0m=\u001b[1mhunter2", "hunter2"],
    ['{"password":"hunter2"}', "hunter2"],
    ["https://user:hunter2@host.example/path", "hunter2"],
    ["open https://host.example/cb?code=hunter2#x", "hunter2"],
    ["app://pair?hunter2", "hunter2"],
    [["sk", "ant", "api03", "hunter2hunter2"].join("-"), "hunter2"],
    [["github", "pat", "11ABCDEFG0hunter2hunter2"].join("_"), "hunter2"],
    [["xoxb", "12345", "hunter2hunter2"].join("-"), "hunter2"],
    [["eyJhbGciOiJI", "eyJzdWIiOiIx", "hunter2hunter2"].join("."), "hunter2"],
    ["q8Zt0Lr5Vw2Xy7Bn4Mk9Pd3Sf6Gh1Jc", "q8Zt0Lr5"],
    ["key=hunter2", "hunter2"],
    ["OPENAI_KEY=hunter2", "hunter2"],
    ["Authorization: token hunter2", "hunter2"],
    ["authorization: Basic hunter2", "hunter2"],
    ['"Authorization": "token hunter2"', "hunter2"],
    ["https://hooks.host.example/services/T0/B0/hunter2", "hunter2"],
    ["https://host.example/hooks/hunter2", "hunter2"],
    ["https://host.example/api/webhooks/12/hunter2", "hunter2"],
    ["hooks.host.example/services/T0/B0/hunter2", "hunter2"],
    ["mail someone@host.example", "someone"],
    ["see /Users/someone/Code/x", "someone"],
    ["-----BEGIN RSA PRIVATE KEY-----\nhunter2\n-----END RSA PRIVATE KEY-----", "hunter2"],
  ])("removes what could sign someone in from case %#", (text, leaked) => {
    expect(scrub(text, 280)).not.toContain(leaked);
  });

  it("keeps ordinary prose on one line and cuts it to length without splitting a character", () => {
    expect(scrub("Merged #12,\n then  ran `vp run check`.", 280)).toBe(
      "Merged #12, then ran `vp run check`.",
    );
    expect(scrub("Fixed src/hooks/useNowMinute.ts:12, the keyboard: done", 280)).toBe(
      "Fixed src/hooks/useNowMinute.ts:12, the keyboard: done",
    );
    const cut = scrub("\u{1F3DB}".repeat(300), 280);
    expect(cut.length).toBeLessThanOrEqual(280);
    expect(cut).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/);
  });
});

describe("parseFactoryConfig", () => {
  const config = (repo: string) =>
    parseFactoryConfig(JSON.stringify({ projects: [{ key: "synthetic-a", name: "A", repo }] }));

  it("takes owner and name", () => {
    expect(config("example-org/almanac.web_2").ok).toBe(true);
  });

  it.each(["--web", "-o/x", "almanac", "a/b/c", "a/..", "a/b --web", "a/b\n", "https://x/y"])(
    "refuses the repository name %j",
    (repo) => {
      expect(config(repo)).toEqual({ ok: false, errorCategory: "bad-config" });
    },
  );
});

describe("collectStatus", () => {
  it("requests gate fields only for open pull requests", async () => {
    const calls: Array<ReadonlyArray<string>> = [];
    const reading = await readPullRequests(
      (command, args) => {
        calls.push(args);
        return Promise.resolve({ ok: true as const, stdout: "[]" });
      },
      project,
      NOW,
    );
    expect(reading.ok).toBe(true);
    const openJson = calls.find((args) => args.includes("--state") && args.includes("open"));
    const mergedJson = calls.find((args) => args.includes("--state") && args.includes("merged"));
    expect(openJson?.[openJson.indexOf("--json") + 1]).toContain("comments");
    expect(openJson?.[openJson.indexOf("--json") + 1]).toContain("statusCheckRollup");
    expect(mergedJson?.[mergedJson.indexOf("--json") + 1]).not.toContain("comments");
    expect(mergedJson?.[mergedJson.indexOf("--json") + 1]).not.toContain("statusCheckRollup");
  });

  it("records each source that fails and still returns a document", async () => {
    const status = await collectStatus({
      home: temporaryHome(),
      now: NOW,
      previous: undefined,
      probeDue: true,
      run: (command) =>
        command === "app"
          ? Promise.reject(new Error("private-value"))
          : Promise.resolve({ ok: false, errorCategory: "timeout" }),
    });
    const { sources } = decoded(status);
    expect(Object.values(sources).map((source) => source.ok)).toEqual(Array(5).fill(false));
    expect(sources.agents.errorCategory).toBe("failed");
    expect(sources.workers.errorCategory).toBe("failed");
    expect(sources.runs.errorCategory).toBe("failed");
    expect(sources.crews.errorCategory).toBe("timeout");
    expect(sources.pullRequests.errorCategory).toBe("not-configured");
    expect(JSON.stringify(status)).not.toContain("private-value");
  });

  const appAnswers = (overrides: Record<string, unknown> = {}) => {
    const row = (id: string, extra: Record<string, unknown> = {}) => ({
      threadId: id,
      projectId: "project-internal-1",
      title: `Synthetic ${id}`,
      status: "running",
      providerInstanceId: "claudeAgent",
      model: "claude-opus-5-5",
      settled: false,
      parentThreadId: null,
      relationshipToParent: null,
      createdAt: iso(NOW - DAY),
      updatedAt: iso(NOW - MINUTE),
      ...extra,
    });
    return {
      "project list --json": [
        {
          id: "project-internal-1",
          title: "Almanac",
          workspaceRoot: "/Users/someone/Code/almanac",
        },
      ],
      "thread list --all-projects --subagents --detail=12 --json": [
        row("thread-foreman-1", {
          branch: "main",
          worktreePath: null,
          pendingRequestCount: 0,
          lastAssistantMessage: "All quiet.",
        }),
        row("thread-worker-1", {
          title: "Senior 1: wren",
          parentThreadId: "thread-foreman-1",
          relationshipToParent: "subagent",
          branch: "factory/wave2-wren",
          worktreePath: WREN,
          pendingRequestCount: 0,
          lastAssistantMessage: null,
        }),
        { not: "a thread" },
      ],
      "workflow list --limit=50 --json": [
        {
          runId: "run-internal-1",
          workflow: "bake-off",
          title: "Wave 2 panels",
          status: "running",
        },
      ],
      ...overrides,
    } as Record<string, unknown>;
  };
  const runApp =
    (answers: Record<string, unknown>, calls: Array<string> = []): Run =>
    (program, args) => {
      calls.push(`${program} ${args.join(" ")}`);
      const answer =
        program === "app" ? answers[args.join(" ")] : program === "git" ? answers.git : undefined;
      return Promise.resolve(
        answer === undefined
          ? { ok: false, errorCategory: "failed" }
          : { ok: true, stdout: typeof answer === "string" ? answer : JSON.stringify(answer) },
      );
    };

  it("reads this app's threads, projects, workflow runs and checkouts through fixed commands", async () => {
    const calls: Array<string> = [];
    const status = await collectStatus({
      home: temporaryHome(),
      now: NOW,
      previous: undefined,
      probeDue: false,
      run: runApp(
        appAnswers({
          git: [
            "worktree /Users/someone/Code/almanac\nHEAD aaaa\nbranch refs/heads/main\n",
            `worktree ${WREN}\nHEAD bbbb\nbranch refs/heads/factory/wave2-wren\n`,
          ].join("\n"),
        }),
        calls,
      ),
    });
    const written = decoded(status);
    expect(written.agents.map((row) => row.title)).toEqual([
      "Synthetic thread-foreman-1",
      "Senior 1: wren",
    ]);
    expect(written.agents[0]).toMatchObject({
      project: "almanac",
      worktree: "almanac",
      lastAssistantMessage: "All quiet.",
    });
    expect(written.workers).toEqual([
      expect.objectContaining({
        stage: "building",
        worktree: "wren",
        branch: "factory/wave2-wren",
        seat: "Senior 1",
      }),
    ]);
    expect(written.runs).toEqual([
      expect.objectContaining({ key: written.workers[0]?.runKey }),
      expect.objectContaining({ objective: "bake-off: Wave 2 panels", wave: 2 }),
    ]);
    expect(
      Object.values(written.sources)
        .slice(0, 3)
        .map((source) => source.ok),
    ).toEqual([true, true, true]);
    // Only the app's own command and git are started for this app's data, each with fixed arguments.
    expect(calls.filter((call) => call.startsWith("app ")).toSorted()).toEqual([
      "app project list --json",
      "app thread list --all-projects --subagents --detail=12 --json",
      "app workflow list --limit=50 --json",
    ]);
    expect(calls.find((call) => call.startsWith("git "))).toBe(
      "git -c core.fsmonitor=false --no-optional-locks -C /Users/someone/Code/almanac worktree list --porcelain",
    );
    expect(JSON.stringify(status)).not.toMatch(/project-internal|run-internal|Users|someone/);
  });

  it("reads pull requests once in 3 minutes, and crews only when asked", async () => {
    const home = temporaryHome();
    const folder = NodePath.join(home, ".infinitearch", "factory");
    NodeFS.mkdirSync(folder, { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(folder, "projects.json"),
      JSON.stringify({ mac: "Synthetic Mac", projects: [project] }),
    );
    const calls: Array<string> = [];
    const run: Run = (program) => {
      calls.push(program);
      return Promise.resolve(
        program === "gh" ? { ok: true, stdout: "[]" } : { ok: false, errorCategory: "failed" },
      );
    };
    const cache = {};
    const collect = (now: number) =>
      collectStatus({ home, now, previous: undefined, probeDue: false, run, cache });
    await collect(NOW);
    const first = calls.filter((program) => program === "gh").length;
    expect(first).toBe(2);
    await collect(NOW + 2 * MINUTE);
    expect(calls.filter((program) => program === "gh")).toHaveLength(first);
    await collect(NOW + 4 * MINUTE);
    expect(calls.filter((program) => program === "gh")).toHaveLength(2 * first);
    expect(calls).not.toContain("probe");
  });

  it("uses the crews a probe answered without asking the crews again", async () => {
    const crews = {
      source: { ok: true, at: NOW - MINUTE, errorCategory: null },
      from: "probe" as const,
      rows: [{ id: "codex", crew: "Codex", status: "live", detail: "ok" }],
    };
    const calls: Array<string> = [];
    const status = await collectStatus({
      home: temporaryHome(),
      now: NOW,
      previous: undefined,
      probeDue: false,
      crews,
      run: (program) => {
        calls.push(program);
        return Promise.resolve({ ok: false, errorCategory: "failed" });
      },
    });
    expect(calls).not.toContain("probe");
    expect(decoded(status).crews).toMatchObject([{ id: "codex", state: "live" }]);
  });

  it("keeps the threads when the checkouts, projects or workflow runs cannot be read", async () => {
    const {
      "project list --json": _,
      "workflow list --limit=50 --json": __,
      ...threadsOnly
    } = appAnswers();
    const status = await collectStatus({
      home: temporaryHome(),
      now: NOW,
      previous: undefined,
      probeDue: false,
      run: runApp(threadsOnly),
    });
    const written = decoded(status);
    expect(written.agents).toHaveLength(2);
    expect(written.agents[0]).toMatchObject({ project: null });
    expect(written.sources.agents.ok).toBe(true);
    expect(written.sources.runs.ok).toBe(false);
  });

  it("marks the threads unread, not empty, when the app's answer is not a list of threads", async () => {
    const status = await collectStatus({
      home: temporaryHome(),
      now: NOW,
      previous: undefined,
      probeDue: false,
      run: runApp(
        appAnswers({ "thread list --all-projects --subagents --detail=12 --json": { rows: [] } }),
      ),
    });
    expect(decoded(status).sources.agents).toEqual({
      ok: false,
      at: NOW,
      errorCategory: "bad-output",
    });
    expect(decoded(status).agents).toEqual([]);
  });

  it("keeps the last probe between probes", async () => {
    const run = (command: string) =>
      Promise.resolve(
        command === "probe"
          ? {
              ok: true as const,
              stdout: JSON.stringify([
                {
                  id: "crew-b",
                  crew: "Crew B",
                  status: "capped",
                  detail: "synthetic balance used up",
                },
              ]),
            }
          : { ok: false as const, errorCategory: "failed" as const },
      );
    const options = { home: temporaryHome(), run };
    const first = await collectStatus({
      ...options,
      now: NOW,
      previous: undefined,
      probeDue: true,
    });
    const second = await collectStatus({
      ...options,
      now: NOW + 2 * MINUTE,
      previous: first,
      probeDue: false,
    });
    expect(second.crews).toEqual([
      expect.objectContaining({ id: "crew-b", state: "needs-top-up" }),
    ]);
    expect(second.sources.crews).toEqual({ ok: true, at: NOW, errorCategory: null });
  });

  it.each([
    ["a null health", null],
    ["no sources", undefined],
    ["a health of the wrong shape", { crews: { ok: "yes", at: "then", errorCategory: "odd" } }],
    ["a health that is no object", { crews: "text" }],
  ])("recovers from a last document with bad crew rows and %s", async (_, sources) => {
    const kept = {
      id: "crew-b",
      name: "Crew B",
      state: "live",
      detail: "synthetic",
      checkedAt: NOW - MINUTE,
      resetsAt: null,
    };
    const home = temporaryHome();
    const status = await collectStatus({
      home,
      now: NOW,
      previous: { schemaVersion: 1, sources, crews: [null, "text", 7, [], {}, kept] },
      probeDue: false,
      run: () => Promise.resolve({ ok: false, errorCategory: "failed" }),
    });
    const written = decoded(status);
    expect(written.crews).toEqual([kept]);
    expect(written.sources.crews).toEqual({ ok: false, at: NOW, errorCategory: "failed" });
  });
});
