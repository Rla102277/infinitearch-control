// oxlint-disable effecttsgo/node-builtin-import -- reads committed fixtures and writes to a temp folder.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as Result from "effect/Result";
import { describe, expect, it } from "vite-plus/test";

import {
  buildStatus,
  collectStatus,
  MAX_STATUS_BYTES,
  parseFactoryConfig,
  type RawPullRequest,
  scrub,
  writeStatusFile,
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

const agent = (extra: Record<string, unknown> = {}) => ({
  orcaSessionId: "11111111-2222-4333-8444-555555555555",
  paneKey: "pane-internal-1:aaaaaaaa-2222-4333-8444-555555555555",
  worktreeId: "99999999-2222-4333-8444-555555555555::/Users/someone/orca/workspaces/almanac/wren",
  hostId: "host-internal",
  kind: "chat",
  agent: "claude",
  state: "working",
  workspace: "wren",
  repo: "almanac",
  title: "Synthetic foreman",
  lastAssistantMessage: "All quiet.",
  updatedAt: NOW - MINUTE,
  ...extra,
});

const worker = (extra: Record<string, unknown> = {}) => ({
  dispatchId: "ctx_internal1",
  taskId: "task_internal1",
  terminal: "term_internal1",
  state: "ready",
  liveness: "live",
  agent: "claude/claude-opus-5-5",
  host: "local",
  workspace: "99999999-2222-4333-8444-555555555555::/Users/someone/orca/workspaces/almanac/wren",
  ...extra,
});

const reading = <A>(value: A) => ({ ok: true as const, value });

const input = {
  now: NOW,
  mac: "Synthetic Mac",
  projects: reading([project]),
  agents: reading([agent()]),
  workers: reading([worker()]),
  runs: reading([{ id: "run_internal1", objective: "Wave 2 panels" }]),
  crews: {
    source: { ok: true, at: NOW, errorCategory: null },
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
});

describe("buildStatus", () => {
  it("drops internal ids and scrubs secrets from every text it keeps", () => {
    const secret = ["ghp", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"].join("_");
    const status = buildStatus({
      ...input,
      agents: reading([agent({ title: `t ${secret}`, lastAssistantMessage: `said ${secret}` })]),
      workers: reading([worker({ attention: [`a ${secret}`], state: `x ${secret}` })]),
      runs: reading([{ id: "run_internal1", objective: `o ${secret}` }]),
      crews: {
        source: { ok: true, at: NOW, errorCategory: null },
        rows: [{ id: "codex", crew: `Codex ${secret}`, status: "capped", detail: `d ${secret}` }],
      },
      pullRequests: new Map([
        [project.key, reading([pullRequest(1, { title: secret, headRefName: `b/${secret}` })])],
      ]),
    });
    const text = JSON.stringify(decoded(status));
    expect(text).not.toContain(secret.slice(0, 12));
    expect(text).not.toMatch(/internal|Users|someone|55555555/);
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
    expect(status.projects[0]?.mergesByDay.map((row) => row.count)).toEqual([1]);
    expect(status.projects[0]?.pullRequests[0]?.wave).toBe(2);
  });

  it("stays within the size limit and says how much it left out", () => {
    const many = <A>(count: number, make: (index: number) => A) =>
      Array.from({ length: count }, (_, index) => make(index));
    const message = "\u{1F3DB} word ".repeat(100);
    const status = buildStatus({
      ...input,
      agents: reading([
        agent({ title: "Synthetic foreman" }),
        ...many(400, (index) =>
          agent({ orcaSessionId: `s${index}`, state: "done", lastAssistantMessage: message }),
        ),
      ]),
      workers: reading(many(500, (index) => worker({ dispatchId: `d${index}` }))),
      pullRequests: new Map([[project.key, reading(many(900, (index) => pullRequest(index + 1)))]]),
    });
    expect(Buffer.byteLength(JSON.stringify(status))).toBeLessThanOrEqual(MAX_STATUS_BYTES);
    expect(decoded(status).agents[0]?.state).toBe("working");
    expect(status.agents.length + status.omitted.agents).toBe(401);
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
    ["orca://pair?hunter2", "hunter2"],
    [["sk", "ant", "api03", "hunter2hunter2"].join("-"), "hunter2"],
    [["github", "pat", "11ABCDEFG0hunter2hunter2"].join("_"), "hunter2"],
    [["xoxb", "12345", "hunter2hunter2"].join("-"), "hunter2"],
    [["eyJhbGciOiJI", "eyJzdWIiOiIx", "hunter2hunter2"].join("."), "hunter2"],
    ["q8Zt0Lr5Vw2Xy7Bn4Mk9Pd3Sf6Gh1Jc", "q8Zt0Lr5"],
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
  const home = () => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "factory-status-"));

  it("records each source that fails and still returns a document", async () => {
    const status = await collectStatus({
      home: home(),
      now: NOW,
      previous: undefined,
      probeDue: true,
      run: (command) =>
        command === "orca"
          ? Promise.reject(new Error("private-value"))
          : Promise.resolve({ ok: false, errorCategory: "timeout" }),
    });
    const { sources } = decoded(status);
    expect(Object.values(sources).map((source) => source.ok)).toEqual(Array(5).fill(false));
    expect(sources.agents.errorCategory).toBe("failed");
    expect(sources.crews.errorCategory).toBe("timeout");
    expect(sources.pullRequests.errorCategory).toBe("not-configured");
    expect(JSON.stringify(status)).not.toContain("private-value");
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
    const options = { home: home(), run };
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
});

describe("writeStatusFile", () => {
  it("replaces the file whole, readable by its owner only", async () => {
    const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "factory-status-"));
    const directory = NodePath.join(home, ".infinitearch", "factory");
    const file = NodePath.join(directory, "status.json");
    NodeFS.mkdirSync(directory, { recursive: true });
    NodeFS.writeFileSync(file, "old", { mode: 0o644 });
    await writeStatusFile(home, { fresh: true });
    expect(NodeFS.readFileSync(file, "utf8")).toBe('{"fresh":true}');
    expect(NodeFS.statSync(file).mode & 0o777).toBe(0o600);
    expect(NodeFS.readdirSync(directory)).toEqual(["status.json"]);
  });
});

// The real snapshot never enters the repo, so this runs only on a Mac that has it, and a failure
// may name a path or a count but never a value.
const snapshotFile = NodePath.join(
  NodeOS.homedir(),
  "Code/.factory-fixtures/factory-snapshot.json",
);

describe("the real snapshot on this Mac", () => {
  it.skipIf(!NodeFS.existsSync(snapshotFile))("fits the contract and leaks no id", () => {
    const outcome = (() => {
      try {
        const raw = JSON.parse(NodeFS.readFileSync(snapshotFile, "utf8"));
        const keys = Object.keys(raw.prs);
        const status = buildStatus({
          now: raw.capturedAt,
          mac: "Synthetic Mac",
          projects: reading(
            keys.map((_, index) => ({
              key: `p${index}`,
              name: "P",
              repo: `example-org/p${index}`,
            })),
          ),
          agents: reading(raw.agents),
          workers: reading(raw.workers),
          runs: reading(raw.runs),
          crews: {
            source: { ok: true, at: raw.capturedAt, errorCategory: null },
            rows: raw.crews,
          },
          pullRequests: new Map(keys.map((key, index) => [`p${index}`, reading(raw.prs[key])])),
        });
        const text = JSON.stringify(status);
        const ids: ReadonlyArray<string> = [
          ...raw.agents.flatMap((row: Record<string, string>) => [row.orcaSessionId, row.paneKey]),
          ...raw.workers.flatMap((row: Record<string, string>) => [row.dispatchId, row.taskId]),
        ];
        const result = decodeFactoryStatus(text);
        return {
          wrongAt: Result.isFailure(result) ? result.failure : [],
          leakedIds: ids.filter((id) => text.includes(id)).length,
          withinLimit: Buffer.byteLength(text) <= MAX_STATUS_BYTES,
          someOfEach: [status.agents, status.workers, status.runs, status.crews].every(
            (rows) => rows.length > 0,
          ),
        };
      } catch {
        return "could not be read as a snapshot";
      }
    })();
    expect(outcome).toEqual({ wrongAt: [], leakedIds: 0, withinLimit: true, someOfEach: true });
  });
});
