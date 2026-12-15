// Plain Node code with no T3 or Effect import, like `factory-status.ts` beside it.
// oxlint-disable effecttsgo/node-builtin-import -- a workflow file runs outside the repo, with Node alone.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { type ErrorCategory, MAX_STATUS_BYTES, type Run, scrub } from "./factory-status.ts";

/** A private repo. Each Mac writes only its own `<label>.json` on one branch. */
export const STATUS_REPO = "Rla102277/ArchambaultAi";
export const STATUS_BRANCH = "factory-status";
export const PUBLISH_EVERY_MS = 5 * 60_000;
/** The store value is read as it stands, so a runaway one is refused before it is walked. */
const MAX_STORED_BYTES = 256 * 1024;
const MAX_TEXT = 120;
const MAX_PULL_REQUESTS = 30;

export const MAC_LABEL = /^[a-z0-9-]{1,24}$/;
const SHA = /^[0-9a-f]{40}$/;
const BRANCH_NAME = /^[A-Za-z0-9_][A-Za-z0-9_./-]{0,99}$/;

export type Row = Readonly<Record<string, unknown>>;
export const isRow = (value: unknown): value is Row =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const rowsOf = (value: unknown): ReadonlyArray<Row> =>
  Array.isArray(value) ? value.filter(isRow) : [];
const count = (value: unknown) =>
  Number.isInteger(value) && Number(value) >= 0 ? Number(value) : 0;
const text = (value: unknown) => scrub(value, MAX_TEXT);
const textOrNull = (value: unknown) => text(value) || null;
const only = <const A extends string>(allowed: ReadonlyArray<A>, value: unknown) =>
  allowed.find((word) => word === value) ?? null;

/** Every string in `value` through `scrub` again, whatever built it. */
export const deepScrub = (value: unknown): unknown => {
  if (typeof value === "string") return scrub(value, MAX_TEXT);
  if (Array.isArray(value)) return value.map(deepScrub);
  if (isRow(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, deepScrub(item)]));
  }
  return value;
};

// What another Mac needs

const tally = <A extends string>(
  rows: ReadonlyArray<Row>,
  field: string,
  words: ReadonlyArray<A>,
) =>
  Object.fromEntries(
    [...words, "unknown"].map((word) => [
      word,
      rows.filter(
        (row) => (words.some((known) => known === row[field]) ? row[field] : "unknown") === word,
      ).length,
    ]),
  );

const health = (value: unknown) => {
  const source = isRow(value) ? value : {};
  return {
    ok: source.ok === true,
    at: count(source.at),
    errorCategory: text(source.errorCategory) || null,
  };
};

/**
 * The part of a status document that another Mac shows read-only: counts, states, crews, pull
 * request numbers and gates, ages and the titles of what needs the owner. Messages, worker rows,
 * agent titles, branches, links and choices stay home. `undefined` when `doc` is no status.
 */
export const toSnapshot = (doc: unknown, label: string) => {
  if (!isRow(doc) || doc.schemaVersion !== 1 || !MAC_LABEL.test(label)) return undefined;
  const capturedAt = count(doc.capturedAt);
  if (capturedAt === 0) return undefined;
  const sources = isRow(doc.sources) ? doc.sources : {};
  const crews = rowsOf(doc.crews);
  const workers = rowsOf(doc.workers);
  const own = rowsOf(doc.macs).find((mac) => mac.label === label) ?? {};
  const snapshot = {
    schemaVersion: 1 as const,
    mac: {
      label,
      snapshotAt: capturedAt,
      kitCommit: textOrNull(own.kitCommit),
      installDone: own.installDone === true,
      crewsSignedIn: crews.filter((crew) => crew.state === "live").map((crew) => text(crew.id)),
      orcaVersion: textOrNull(own.orcaVersion),
    },
    capturedAt,
    sources: Object.fromEntries(
      ["agents", "workers", "runs", "crews", "pullRequests"].map((name) => [
        name,
        health(sources[name]),
      ]),
    ),
    counts: {
      agents: tally(rowsOf(doc.agents), "state", ["working", "blocked", "waiting", "done"]),
      workers: tally(workers, "stage", [
        "queued",
        "building",
        "in-review",
        "needs-you",
        "merged",
        "done",
        "failed",
        "stopped",
      ]),
      flagged: workers.filter((worker) => worker.flag !== null && worker.flag !== undefined).length,
      runs: rowsOf(doc.runs).length,
    },
    crews: crews.map((crew) => ({
      id: text(crew.id),
      name: text(crew.name),
      state: text(crew.state),
      checkedAt: count(crew.checkedAt),
      resetsAt: crew.resetsAt === null ? null : count(crew.resetsAt),
    })),
    projects: rowsOf(doc.projects).map((project) => ({
      key: text(project.key),
      name: text(project.name),
      source: health(project.source),
      pullRequests: rowsOf(project.pullRequests)
        .slice(0, MAX_PULL_REQUESTS)
        .map((pull) => ({
          number: count(pull.number),
          state: only(["open", "merged"], pull.state),
          draft: pull.draft === true,
          wave: pull.wave === null ? null : count(pull.wave),
          createdAt: count(pull.createdAt),
          mergedAt: pull.mergedAt === null ? null : count(pull.mergedAt),
          ci: only(["passing", "failing", "pending", "none"], pull.ci),
          localCheck: only(["pass", "fail", "pending"], pull.localCheck),
          gates: isRow(pull.gates)
            ? {
                verdict: only(["pass", "fail", "pending"], pull.gates.verdict),
                security: only(["pass", "block", "pending"], pull.gates.security),
                design: only(["pass", "fail", "pending", "not-needed"], pull.gates.design),
                qa: only(["pass", "fail", "pending"], pull.gates.qa),
              }
            : null,
        })),
      mergesByDay: rowsOf(project.mergesByDay).map((day) => ({
        day: text(day.day),
        count: count(day.count),
      })),
    })),
    mergeQueue: isRow(doc.mergeQueue)
      ? {
          state: only(["moving", "stopped"], doc.mergeQueue.state),
          entries: rowsOf(doc.mergeQueue.entries).map((entry) => ({
            project: text(entry.project),
            number: count(entry.number),
          })),
        }
      : null,
    needsYou: rowsOf(doc.needsYou).map((item) => ({
      kind: text(item.kind),
      title: text(item.title),
      project: textOrNull(item.project),
      since: count(item.since),
    })),
  };
  // Scrubbed again after the shaping, so nothing new it built can carry a secret out.
  return deepScrub(snapshot) as typeof snapshot;
};
export type Snapshot = NonNullable<ReturnType<typeof toSnapshot>>;

// The label

/** `mac.json` (`{"label": …}`) or the `mac` of `projects.json`, in the factory folder. */
export const readMacLabel = async (home: string): Promise<string | undefined> => {
  const folder = NodePath.join(home, ".infinitearch", "factory");
  const labelIn = async (file: string, key: string) => {
    try {
      const parsed: unknown = JSON.parse(
        await NodeFSP.readFile(NodePath.join(folder, file), "utf8"),
      );
      const found = isRow(parsed) ? parsed[key] : undefined;
      return typeof found === "string" && MAC_LABEL.test(found) ? found : undefined;
    } catch {
      return undefined;
    }
  };
  return (await labelIn("mac.json", "label")) ?? (await labelIn("projects.json", "mac"));
};

// Publishing

export type PublishResult =
  | { readonly published: true; readonly created: boolean }
  | {
      readonly published: false;
      readonly reason: "synthetic" | "not-newer" | "invalid" | ErrorCategory;
    };

const gh = async (run: Run, args: ReadonlyArray<string>) => {
  try {
    return await run("gh", ["api", ...args]);
  } catch {
    return { ok: false, errorCategory: "failed" } as const;
  }
};
const json = (stdout: string): unknown => {
  try {
    return JSON.parse(stdout);
  } catch {
    return undefined;
  }
};

/** Makes the status branch from the default branch when it is not there. */
const ensureBranch = async (run: Run): Promise<ErrorCategory | null> => {
  const refs = await gh(run, [`repos/${STATUS_REPO}/git/matching-refs/heads/${STATUS_BRANCH}`]);
  if (!refs.ok) return refs.errorCategory;
  const listed = json(refs.stdout);
  if (!Array.isArray(listed)) return "bad-output";
  if (rowsOf(listed).some((ref) => ref.ref === `refs/heads/${STATUS_BRANCH}`)) return null;
  const base = await gh(run, [`repos/${STATUS_REPO}`, "--jq", ".default_branch"]);
  if (!base.ok) return base.errorCategory;
  const name = base.stdout.trim();
  if (!BRANCH_NAME.test(name)) return "bad-output";
  const tip = await gh(run, [`repos/${STATUS_REPO}/git/ref/heads/${name}`, "--jq", ".object.sha"]);
  if (!tip.ok) return tip.errorCategory;
  const sha = tip.stdout.trim();
  if (!SHA.test(sha)) return "bad-output";
  const made = await gh(run, [
    "--method",
    "POST",
    `repos/${STATUS_REPO}/git/refs`,
    "--silent",
    "-f",
    `ref=refs/heads/${STATUS_BRANCH}`,
    "-f",
    `sha=${sha}`,
  ]);
  return made.ok ? null : made.errorCategory;
};

/** The files at the top of the status branch, by name. A listing never answers 404. */
export const listStatusFiles = async (
  run: Run,
): Promise<
  | { readonly ok: true; readonly files: ReadonlyMap<string, string> }
  | { readonly ok: false; readonly errorCategory: ErrorCategory }
> => {
  const listing = await gh(run, [`repos/${STATUS_REPO}/contents?ref=${STATUS_BRANCH}`]);
  if (!listing.ok) return listing;
  const entries = json(listing.stdout);
  if (!Array.isArray(entries)) return { ok: false, errorCategory: "bad-output" };
  const files = new Map<string, string>();
  for (const entry of rowsOf(entries)) {
    if (typeof entry.name === "string" && typeof entry.sha === "string" && SHA.test(entry.sha)) {
      files.set(entry.name, entry.sha);
    }
  }
  return { ok: true, files };
};

/** Whether the stored document is worth publishing now: real, valid and newer than the last. */
export const publishable = (
  stored: unknown,
  lastPublishedAt: number,
): { readonly doc: Row } | { readonly skip: PublishResult } => {
  if (!isRow(stored) || stored.schemaVersion !== 1)
    return { skip: { published: false, reason: "invalid" } };
  if (stored.synthetic === true) return { skip: { published: false, reason: "synthetic" } };
  if (count(stored.capturedAt) <= lastPublishedAt) {
    return { skip: { published: false, reason: "not-newer" } };
  }
  return { doc: stored };
};

/**
 * Writes this Mac's snapshot. Never rejects, and the result holds a category at most: what `gh`
 * printed, its sign-in state and its token never leave this function.
 */
export const publishSnapshot = async (options: {
  readonly run: Run;
  readonly label: string;
  readonly stored: unknown;
  readonly lastPublishedAt: number;
}): Promise<PublishResult> => {
  const { run, label, stored, lastPublishedAt } = options;
  try {
    if (typeof stored === "string" && stored.length > MAX_STORED_BYTES) {
      return { published: false, reason: "too-large" };
    }
    const doc = typeof stored === "string" ? json(stored) : stored;
    const checked = publishable(doc, lastPublishedAt);
    if ("skip" in checked) return checked.skip;
    const snapshot = toSnapshot(checked.doc, label);
    if (snapshot === undefined) return { published: false, reason: "invalid" };
    const body = JSON.stringify(snapshot);
    if (Buffer.byteLength(body) > MAX_STATUS_BYTES)
      return { published: false, reason: "too-large" };
    const branch = await ensureBranch(run);
    if (branch !== null) return { published: false, reason: branch };
    const listing = await listStatusFiles(run);
    if (!listing.ok) return { published: false, reason: listing.errorCategory };
    const file = `${label}.json`;
    const sha = listing.files.get(file);
    const put = await gh(run, [
      "--method",
      "PUT",
      `repos/${STATUS_REPO}/contents/${file}`,
      "--silent",
      "-f",
      `message=factory status ${label}`,
      "-f",
      `branch=${STATUS_BRANCH}`,
      "-f",
      `content=${Buffer.from(body).toString("base64")}`,
      ...(sha === undefined ? [] : ["-f", `sha=${sha}`]),
    ]);
    return put.ok
      ? { published: true, created: sha === undefined }
      : { published: false, reason: put.errorCategory };
  } catch {
    return { published: false, reason: "failed" };
  }
};
