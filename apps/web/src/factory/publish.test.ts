// oxlint-disable effecttsgo/node-builtin-import -- reads committed fixtures and writes to a temp folder.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Result from "effect/Result";
import { describe, expect, it } from "vite-plus/test";

import type { Run } from "../../../../factory/workflows/lib/factory-status";
import { parseOtherMac, readOtherMacs } from "../../../../factory/workflows/lib/other-macs";
import {
  publishSnapshot,
  readMacLabel,
  STATUS_BRANCH,
  toSnapshot,
} from "../../../../factory/workflows/lib/publish";
import { decodeFactoryStatus } from "./types";

const NOW = 1_800_000_000_000;
const SHA = "a".repeat(40);
const TOKEN = `ghp_${"x7Q2".repeat(8)}`;

const health = { ok: true, at: NOW, errorCategory: null };
const stored = (extra: Record<string, unknown> = {}) => ({
  schemaVersion: 1,
  mac: { label: "Synthetic Mac" },
  capturedAt: NOW,
  sources: { agents: health, workers: health, runs: health, crews: health, pullRequests: health },
  omitted: { agents: 0, workers: 0, runs: 0, pullRequests: 0 },
  agents: [
    {
      key: "synthetic-a",
      state: "working",
      title: "Synthetic agent title",
      lastAssistantMessage: `secret chatter ${TOKEN}`,
    },
  ],
  workers: [{ key: "synthetic-w", stage: "building", flag: null, lastMessage: "worker words" }],
  runs: [{ key: "synthetic-r", objective: "Synthetic objective", wave: 1 }],
  crews: [
    {
      id: "synthetic-crew",
      name: "Synthetic Crew",
      state: "live",
      detail: "d",
      checkedAt: NOW,
      resetsAt: null,
    },
  ],
  projects: [
    {
      key: "synthetic-almanac",
      name: "Synthetic Almanac",
      repo: "example-org/almanac",
      source: health,
      pullRequests: [
        {
          number: 7,
          title: "Synthetic PR title",
          state: "open",
          draft: false,
          branch: "factory/synthetic",
          wave: 1,
          createdAt: NOW,
          mergedAt: null,
          ci: "passing",
          gates: { verdict: "pass", security: "pending", design: "not-needed", qa: "pending" },
        },
      ],
      mergesByDay: [{ day: "2026-12-14", count: 2 }],
    },
  ],
  needsYou: [
    {
      key: "synthetic-n",
      kind: "decision",
      title: `Pick one ${TOKEN}`,
      project: null,
      since: NOW,
      choices: ["a"],
      url: "https://example.com/x",
    },
  ],
  ...extra,
});

type Call = ReadonlyArray<string>;
const fakeGh = (options: {
  branch?: boolean;
  files?: ReadonlyArray<{ name: string; sha: string }>;
  exit?: "needs-sign-in";
  raw?: Record<string, string>;
}) => {
  const calls: Array<Call> = [];
  const run: Run = async (program, args) => {
    calls.push([program, ...args]);
    if (options.exit !== undefined) return { ok: false, errorCategory: options.exit };
    const path = args.find((arg) => arg.startsWith("repos/")) ?? "";
    const verb = args.includes("PUT") ? "PUT" : args.includes("POST") ? "POST" : "GET";
    if (path.includes("matching-refs")) {
      return {
        ok: true,
        stdout: JSON.stringify(
          options.branch === false ? [] : [{ ref: `refs/heads/${STATUS_BRANCH}` }],
        ),
      };
    }
    if (path.endsWith("git/ref/heads/main")) return { ok: true, stdout: `${SHA}\n` };
    if (verb === "GET" && args.includes(".default_branch")) return { ok: true, stdout: "main\n" };
    if (verb === "GET" && path.includes("/contents?ref=")) {
      return { ok: true, stdout: JSON.stringify(options.files ?? []) };
    }
    if (verb === "GET" && path.includes("/contents/")) {
      const name = path.split("/contents/")[1]!.split("?")[0]!;
      const body = options.raw?.[name];
      return body === undefined
        ? { ok: false, errorCategory: "failed" }
        : { ok: true, stdout: body };
    }
    return { ok: true, stdout: "" };
  };
  return { run, calls };
};

const publish = (run: Run, doc: unknown = stored(), lastPublishedAt = 0) =>
  publishSnapshot({ run, label: "mbp", stored: doc, lastPublishedAt });
const put = (calls: ReadonlyArray<Call>) => calls.find((call) => call.includes("PUT"));
const sentBody = (call: Call | undefined) => {
  const content = call?.find((arg) => arg.startsWith("content="))?.slice(8) ?? "";
  return Buffer.from(content, "base64").toString("utf8");
};

describe("publishSnapshot", () => {
  it("updates an existing file with its sha", async () => {
    const { run, calls } = fakeGh({ files: [{ name: "mbp.json", sha: "b".repeat(40) }] });
    expect(await publish(run)).toEqual({ published: true, created: false });
    const call = put(calls)!;
    expect(call).toContain(`sha=${"b".repeat(40)}`);
    expect(call).toContain("repos/Rla102277/ArchambaultAi/contents/mbp.json");
    expect(call).toContain(`branch=${STATUS_BRANCH}`);
  });

  it("creates the file, and the branch when it is absent", async () => {
    const { run, calls } = fakeGh({ branch: false });
    expect(await publish(run)).toEqual({ published: true, created: true });
    expect(put(calls)!.some((arg) => arg.startsWith("sha="))).toBe(false);
    const post = calls.find((call) => call.includes("POST"))!;
    expect(post).toContain(`ref=refs/heads/${STATUS_BRANCH}`);
    expect(post).toContain(`sha=${SHA}`);
  });

  it("reports gh exit 4 as needs-sign-in and does not throw", async () => {
    const { run } = fakeGh({ exit: "needs-sign-in" });
    expect(await publish(run)).toEqual({ published: false, reason: "needs-sign-in" });
  });

  it("never rejects when the runner does", async () => {
    const run: Run = () => Promise.reject(new Error(TOKEN));
    expect(await publish(run)).toEqual({ published: false, reason: "failed" });
  });

  it("refuses non-JSON, oversized and wrong-shape values without calling gh", async () => {
    const { run, calls } = fakeGh({});
    expect(await publish(run, "{not json")).toEqual({ published: false, reason: "invalid" });
    expect(await publish(run, "x".repeat(300_000))).toEqual({
      published: false,
      reason: "too-large",
    });
    expect(await publish(run, { schemaVersion: 2 })).toEqual({
      published: false,
      reason: "invalid",
    });
    const huge = stored({
      needsYou: Array.from({ length: 2_000 }, (_, i) => ({
        kind: "blocked",
        title: `t${i}`.repeat(20),
        project: null,
        since: NOW,
      })),
    });
    expect(await publish(run, huge)).toEqual({ published: false, reason: "too-large" });
    expect(calls).toEqual([]);
  });

  it("skips synthetic documents and ones that are not newer", async () => {
    const { run, calls } = fakeGh({});
    expect(await publish(run, stored({ synthetic: true }))).toEqual({
      published: false,
      reason: "synthetic",
    });
    expect(await publish(run, stored(), NOW)).toEqual({ published: false, reason: "not-newer" });
    expect(calls).toEqual([]);
  });

  it("sends no token, message text or link, and leaks nothing in the result", async () => {
    const { run, calls } = fakeGh({});
    const result = await publish(run);
    const everything = JSON.stringify([calls, result]) + sentBody(put(calls));
    expect(everything).not.toContain(TOKEN);
    const body = sentBody(put(calls));
    expect(body).not.toContain("secret chatter");
    expect(body).not.toContain("worker words");
    expect(body).not.toContain("example.com");
    expect(body).toContain("Pick one");
    expect(calls.every((call) => call[0] === "gh" && call[1] === "api")).toBe(true);
  });
});

describe("snapshot", () => {
  it("fits the contract's Mac and keeps counts and gates", () => {
    const snapshot = toSnapshot(stored(), "mbp")!;
    expect(snapshot.counts.agents.working).toBe(1);
    expect(snapshot.projects[0]!.pullRequests[0]!.gates!.verdict).toBe("pass");
    const fixture = JSON.parse(
      NodeFS.readFileSync(
        NodePath.join(import.meta.dirname, "fixtures/factory-status.synthetic.json"),
        "utf8",
      ),
    );
    const doc = { ...fixture, macs: [snapshot.mac] };
    expect(Result.isSuccess(decodeFactoryStatus(JSON.stringify(doc)))).toBe(true);
  });
});

describe("readMacLabel", () => {
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "factory-mac-"));
  const folder = NodePath.join(home, ".infinitearch", "factory");
  NodeFS.mkdirSync(folder, { recursive: true });
  it("accepts only [a-z0-9-]{1,24}", async () => {
    expect(await readMacLabel(home)).toBeUndefined();
    NodeFS.writeFileSync(
      NodePath.join(folder, "projects.json"),
      JSON.stringify({ mac: "A name for this Mac" }),
    );
    expect(await readMacLabel(home)).toBeUndefined();
    NodeFS.writeFileSync(NodePath.join(folder, "projects.json"), JSON.stringify({ mac: "mini-2" }));
    expect(await readMacLabel(home)).toBe("mini-2");
    NodeFS.writeFileSync(
      NodePath.join(folder, "mac.json"),
      JSON.stringify({ label: "Randys-MBP.local" }),
    );
    expect(await readMacLabel(home)).toBe("mini-2");
    NodeFS.writeFileSync(NodePath.join(folder, "mac.json"), JSON.stringify({ label: "mbp" }));
    expect(await readMacLabel(home)).toBe("mbp");
    NodeFS.rmSync(home, { recursive: true, force: true });
  });
});

describe("readOtherMacs", () => {
  const published = (label: string, at: number) =>
    JSON.stringify(toSnapshot(stored({ capturedAt: at }), label));

  it("reads the other labels with their age and leaves bad files out", async () => {
    const { run, calls } = fakeGh({
      files: [
        { name: "mbp.json", sha: SHA },
        { name: "mini.json", sha: SHA },
        { name: "studio.json", sha: SHA },
        { name: "Bad Name.json", sha: SHA },
        { name: "README.md", sha: SHA },
      ],
      raw: { "mini.json": published("mini", NOW - 120_000), "studio.json": "{not json" },
    });
    const result = await readOtherMacs({ run, self: "mbp", now: NOW });
    expect(result.ok && result.macs.map((entry) => [entry.mac.label, entry.ageMs])).toEqual([
      ["mini", 120_000],
    ]);
    expect(calls.flat().some((arg) => arg.includes("mbp.json?ref"))).toBe(false);
  });

  it("fails by category and rejects a file named for another Mac", async () => {
    expect(
      await readOtherMacs({ run: fakeGh({ exit: "needs-sign-in" }).run, self: "mbp", now: NOW }),
    ).toEqual({
      ok: false,
      errorCategory: "needs-sign-in",
    });
    expect(parseOtherMac("mini.json", published("studio", NOW), NOW)).toBeUndefined();
    expect(parseOtherMac("mini.json", published("mini", NOW + 5_000), NOW)!.ageMs).toBe(0);
  });
});
