// Plain Node code so workflow collection and the web contract test can share it.
// oxlint-disable effecttsgo/node-builtin-import -- this workflow runs outside the repo with Node alone.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { scrub, type ErrorCategory, type Run } from "./factory-status.ts";

const INSTALL_APP = "/Applications/Infinite Arch Factory.app";
const KIT_PATH = (home: string) => NodePath.join(home, "Code", "infinitearch-agent-kit");
const PARITY_FIELDS = [
  "kitCommit",
  "installDone",
  "installVersion",
  "crewsSignedIn",
  "orcaVersion",
] as const;

type CrewReading = {
  readonly ok: boolean;
  readonly errorCategory: ErrorCategory | null;
  readonly rows: ReadonlyArray<Readonly<Record<string, unknown>>>;
};

export type ParitySnapshot = {
  readonly label: string;
  readonly snapshotAt: number;
  readonly kitCommit: string | null;
  readonly installDone: boolean | null;
  readonly installVersion: string | null;
  readonly crewsSignedIn: ReadonlyArray<string> | null;
  readonly orcaVersion: string | null;
  readonly errorCategories: Readonly<Record<(typeof PARITY_FIELDS)[number], ErrorCategory | null>>;
};

type Reading<A> = { readonly value: A; readonly errorCategory: ErrorCategory | null };

export const parseKitCommit = (stdout: string): string | null => {
  const commit = stdout.trim();
  return /^[0-9a-f]{4,40}$/i.test(commit) ? commit : null;
};

export const parseOrcaVersion = (stdout: string): string | null => {
  const firstLine = stdout.split(/\r?\n/, 1)[0] ?? "";
  const version = scrub(firstLine, 80);
  return /\b\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?\b/.test(version) ? version : null;
};

export const parseInstallVersion = (plist: string): string | null => {
  const match =
    /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/.exec(plist) ??
    /<key>CFBundleVersion<\/key>\s*<string>([^<]+)<\/string>/.exec(plist);
  return match === null ? null : scrub(match[1], 80) || null;
};

const readCommand = async <A>(
  run: Run,
  program: "git" | "orca",
  args: ReadonlyArray<string>,
  parse: (stdout: string) => A | null,
): Promise<Reading<A | null>> => {
  try {
    const output = await run(program, args);
    if (!output.ok) return { value: null, errorCategory: output.errorCategory };
    const value = parse(output.stdout);
    return value === null
      ? { value: null, errorCategory: "bad-output" }
      : { value, errorCategory: null };
  } catch {
    return { value: null, errorCategory: "failed" };
  }
};

const readInstall = async (): Promise<{
  readonly done: Reading<boolean | null>;
  readonly version: Reading<string | null>;
}> => {
  try {
    await NodeFSP.access(INSTALL_APP);
  } catch (error) {
    const category =
      (error as NodeJS.ErrnoException).code === "ENOENT" ? "not-installed" : "failed";
    return {
      done:
        category === "not-installed"
          ? { value: false, errorCategory: null }
          : { value: null, errorCategory: category },
      version: { value: null, errorCategory: category },
    };
  }

  try {
    const plist = await NodeFSP.readFile(
      NodePath.join(INSTALL_APP, "Contents", "Info.plist"),
      "utf8",
    );
    const version = parseInstallVersion(plist);
    return {
      done: { value: true, errorCategory: null },
      version: {
        value: version,
        errorCategory: version === null ? "bad-output" : null,
      },
    };
  } catch {
    return {
      done: { value: true, errorCategory: null },
      version: { value: null, errorCategory: "failed" },
    };
  }
};

const crewNames = (rows: CrewReading["rows"]): ReadonlyArray<string> => [
  ...new Set(
    rows.flatMap((row) => {
      const state = row.status ?? row.state;
      if (state !== "live" && state !== "capped" && state !== "needs-top-up") return [];
      const name = scrub(row.crew ?? row.name ?? row.id, 60);
      return name === "" ? [] : [name];
    }),
  ),
];

/** Collects independent local facts; one unavailable source never hides the others. */
export const collectParity = async (options: {
  readonly label: string;
  readonly now: number;
  readonly home: string;
  readonly run: Run;
  readonly crews: CrewReading;
}): Promise<ParitySnapshot> => {
  const [kit, install, crews, orca] = await Promise.all([
    readCommand(
      options.run,
      "git",
      ["-C", KIT_PATH(options.home), "rev-parse", "--short", "HEAD"],
      parseKitCommit,
    ),
    readInstall(),
    Promise.resolve(
      options.crews.ok
        ? { value: crewNames(options.crews.rows), errorCategory: null }
        : {
            value: null,
            errorCategory: options.crews.errorCategory ?? "failed",
          },
    ),
    readCommand(options.run, "orca", ["--version"], parseOrcaVersion),
  ]);
  return {
    label: scrub(options.label, 40) || "This Mac",
    snapshotAt: options.now,
    kitCommit: kit.value,
    installDone: install.done.value,
    installVersion: install.version.value,
    crewsSignedIn: crews.value,
    orcaVersion: orca.value,
    errorCategories: {
      kitCommit: kit.errorCategory,
      installDone: install.done.errorCategory,
      installVersion: install.version.errorCategory,
      crewsSignedIn: crews.errorCategory,
      orcaVersion: orca.errorCategory,
    },
  };
};

type ParityDifference =
  | {
      readonly kind: "kit-commit" | "orca-version";
      readonly values: ReadonlyArray<{ readonly mac: string; readonly value: string }>;
    }
  | { readonly kind: "install-missing"; readonly macs: ReadonlyArray<string> }
  | {
      readonly kind: "crew-sign-in";
      readonly crew: string;
      readonly signedIn: ReadonlyArray<string>;
      readonly notSignedIn: ReadonlyArray<string>;
    };

const differingValues = (
  macs: ReadonlyArray<ParityComparable>,
  field: "kitCommit" | "orcaVersion",
): ReadonlyArray<{ readonly mac: string; readonly value: string }> => {
  const values = macs.flatMap((mac) => {
    const value = mac[field];
    return value === null ? [] : [{ mac: mac.label, value }];
  });
  return new Set(values.map(({ value }) => value)).size > 1 ? values : [];
};

type ParityComparable = Pick<
  ParitySnapshot,
  "label" | "kitCommit" | "installDone" | "crewsSignedIn" | "orcaVersion"
>;

/** Finds only differences supported by known values; null means that Mac has not reported it. */
export const compareParity = (
  local: ParityComparable,
  others: ReadonlyArray<ParityComparable>,
): ReadonlyArray<ParityDifference> => {
  const macs = [local, ...others];
  const differences: Array<ParityDifference> = [];
  const commits = differingValues(macs, "kitCommit");
  if (commits.length > 0) differences.push({ kind: "kit-commit", values: commits });

  const missing = macs.filter(({ installDone }) => installDone === false).map(({ label }) => label);
  if (missing.length > 0) differences.push({ kind: "install-missing", macs: missing });

  const knownCrewRows = macs.filter(
    (mac): mac is ParityComparable & { readonly crewsSignedIn: ReadonlyArray<string> } =>
      mac.crewsSignedIn !== null,
  );
  const allCrews = new Set(knownCrewRows.flatMap(({ crewsSignedIn }) => crewsSignedIn));
  for (const crew of [...allCrews].toSorted()) {
    const signedIn = knownCrewRows
      .filter(({ crewsSignedIn }) => crewsSignedIn.includes(crew))
      .map(({ label }) => label);
    const notSignedIn = knownCrewRows
      .filter(({ crewsSignedIn }) => !crewsSignedIn.includes(crew))
      .map(({ label }) => label);
    if (signedIn.length > 0 && notSignedIn.length > 0) {
      differences.push({ kind: "crew-sign-in", crew, signedIn, notSignedIn });
    }
  }

  const versions = differingValues(macs, "orcaVersion");
  if (versions.length > 0) differences.push({ kind: "orca-version", values: versions });
  return differences;
};
