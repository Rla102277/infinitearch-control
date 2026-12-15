// The read side of `publish.ts`: what the other Macs published. Not wired into the status
// workflow yet; it calls `readOtherMacs` once the Macs section needs it.
import {
  deepScrub,
  isRow,
  listStatusFiles,
  MAC_LABEL,
  type Row,
  STATUS_BRANCH,
  STATUS_REPO,
} from "./publish.ts";
import { type ErrorCategory, MAX_STATUS_BYTES, type Run } from "./factory-status.ts";

const MAX_OTHER_MACS = 8;

/** The shape of `Mac` in `apps/web/src/factory/types.ts`. */
export interface OtherMac {
  readonly label: string;
  readonly snapshotAt: number | null;
  readonly kitCommit: string | null;
  readonly installDone: boolean;
  readonly crewsSignedIn: ReadonlyArray<string>;
  readonly orcaVersion: string | null;
}

export interface OtherMacReading {
  readonly mac: OtherMac;
  /** Milliseconds since the Mac published, never negative. */
  readonly ageMs: number;
  /** The published document, scrubbed again. Still data from elsewhere: a page shows, never obeys. */
  readonly snapshot: Row;
}

const textOrNull = (value: unknown) => (typeof value === "string" ? value : null);

/** `file`'s text as a snapshot of the Mac it is named for, or `undefined`. */
export const parseOtherMac = (
  file: string,
  body: string,
  now: number,
): OtherMacReading | undefined => {
  if (Buffer.byteLength(body) > MAX_STATUS_BYTES) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return undefined;
  }
  if (!isRow(parsed) || parsed.schemaVersion !== 1 || !isRow(parsed.mac)) return undefined;
  const clean = deepScrub(parsed);
  if (!isRow(clean) || !isRow(clean.mac)) return undefined;
  const { label, snapshotAt, crewsSignedIn } = clean.mac;
  if (typeof label !== "string" || !MAC_LABEL.test(label) || `${label}.json` !== file)
    return undefined;
  if (!Number.isInteger(snapshotAt) || Number(snapshotAt) <= 0) return undefined;
  if (!Array.isArray(crewsSignedIn) || !crewsSignedIn.every((id) => typeof id === "string")) {
    return undefined;
  }
  return {
    mac: {
      label,
      snapshotAt: Number(snapshotAt),
      kitCommit: textOrNull(clean.mac.kitCommit),
      installDone: clean.mac.installDone === true,
      crewsSignedIn: crewsSignedIn as ReadonlyArray<string>,
      orcaVersion: textOrNull(clean.mac.orcaVersion),
    },
    ageMs: Math.max(0, now - Number(snapshotAt)),
    snapshot: clean,
  };
};

/**
 * The other Macs' last snapshots, read-only. A file that does not fit is left out; only a failure
 * to list the branch fails the whole read. Never rejects.
 */
export const readOtherMacs = async (options: {
  readonly run: Run;
  /** This Mac's label, which is not read back. */
  readonly self: string;
  readonly now: number;
}): Promise<
  | { readonly ok: true; readonly macs: ReadonlyArray<OtherMacReading> }
  | { readonly ok: false; readonly errorCategory: ErrorCategory }
> => {
  const { run, self, now } = options;
  try {
    const listing = await listStatusFiles(run);
    if (!listing.ok) return listing;
    const names = [...listing.files.keys()]
      .filter((name) => name.endsWith(".json") && MAC_LABEL.test(name.slice(0, -5)))
      .filter((name) => name !== `${self}.json`)
      .sort()
      .slice(0, MAX_OTHER_MACS);
    const read = await Promise.all(
      names.map(async (name) => {
        const output = await run("gh", [
          "api",
          "-H",
          "Accept: application/vnd.github.raw+json",
          `repos/${STATUS_REPO}/contents/${name}?ref=${STATUS_BRANCH}`,
        ]).catch(() => undefined);
        return output?.ok === true ? parseOtherMac(name, output.stdout, now) : undefined;
      }),
    );
    return { ok: true, macs: read.filter((entry) => entry !== undefined) };
  } catch {
    return { ok: false, errorCategory: "failed" };
  }
};
