export interface WorkerRow {
  readonly dispatchId?: unknown;
}

export interface WorkerPage {
  readonly workers: ReadonlyArray<WorkerRow>;
  readonly totalCount: number | null;
  readonly nextCursor: string | null;
}

type PageOutput<E extends string> =
  | { readonly ok: true; readonly stdout: string }
  | { readonly ok: false; readonly errorCategory: E };

const isRow = (value: unknown): value is WorkerRow & Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null;

/** Reads the stable page fields without retaining any CLI envelope or metadata. */
export const parseWorkerPage = (text: string): WorkerPage | undefined => {
  let output: unknown;
  try {
    output = JSON.parse(text);
  } catch {
    return undefined;
  }
  const result = isRow(output) && isRow(output.result) ? output.result : undefined;
  if (!result || !Array.isArray(result.workers)) return undefined;
  const nextCursor =
    result.nextCursor === undefined || result.nextCursor === null
      ? null
      : typeof result.nextCursor === "string" &&
          result.nextCursor.length > 0 &&
          result.nextCursor.length <= 2_048 &&
          !/[\u0000-\u001f\u007f]/.test(result.nextCursor)
        ? result.nextCursor
        : undefined;
  if (nextCursor === undefined) return undefined;
  return {
    workers: result.workers.filter(isRow),
    totalCount:
      typeof result.totalCount === "number" &&
      Number.isSafeInteger(result.totalCount) &&
      result.totalCount >= 0
        ? result.totalCount
        : null,
    nextCursor,
  };
};

/** Drops duplicate dispatches if a changing list overlaps two cursor pages. */
export const uniqueWorkerRows = <A extends WorkerRow>(rows: ReadonlyArray<A>): Array<A> => {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const id = row.dispatchId;
    if (typeof id !== "string" || id.length === 0) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
};

export const countOmittedWorkers = (totalCount: number | null, observed: number): number =>
  totalCount === null || !Number.isSafeInteger(observed) || observed < 0
    ? 0
    : Math.max(0, totalCount - observed);

/** Fetches bounded pages through an injected runner and keeps partial results on error. */
export const readWorkerList = async <E extends string>(
  run: (args: ReadonlyArray<string>) => Promise<PageOutput<E>>,
): Promise<{
  readonly rows: ReadonlyArray<WorkerRow>;
  readonly omitted: number;
  readonly errorCategory?: E | "bad-output" | "failed";
}> => {
  const rows: Array<WorkerRow> = [];
  const seenCursors = new Set<string>();
  let cursor: string | undefined;
  let totalCount: number | null = null;
  let errorCategory: E | "bad-output" | "failed" | undefined;
  while (true) {
    const args = [
      "orchestration",
      "worker-list",
      "--full",
      "--json",
      "--limit",
      "100",
      ...(cursor === undefined ? [] : ["--cursor", cursor]),
    ];
    let output: PageOutput<E>;
    try {
      output = await run(args);
    } catch {
      errorCategory = "failed";
      break;
    }
    if (!output.ok) {
      errorCategory = output.errorCategory;
      break;
    }
    const page = parseWorkerPage(output.stdout);
    if (page === undefined) {
      errorCategory = "bad-output";
      break;
    }
    rows.push(...page.workers);
    totalCount ??= page.totalCount;
    if (page.nextCursor === null) break;
    if (seenCursors.has(page.nextCursor)) {
      errorCategory = "bad-output";
      break;
    }
    seenCursors.add(page.nextCursor);
    cursor = page.nextCursor;
  }
  const unique = uniqueWorkerRows(rows);
  return {
    rows: unique,
    omitted: countOmittedWorkers(totalCount, unique.length),
    ...(errorCategory === undefined ? {} : { errorCategory }),
  };
};

export const workerFlag = (
  stage: string,
  liveness: string,
  reason: unknown,
  updatedAt: number,
  now: number,
): "failed" | "exited" | "stalled" | "unverifiable" | null => {
  if (stage === "failed") return "failed";
  if (stage === "done" || stage === "stopped") return null;
  if (liveness === "exited" && stage !== "needs-you") return "exited";
  if (reason === "stale_status") return "stalled";
  if (liveness === "unverifiable") return "unverifiable";
  const quiet = updatedAt > 0 && now - updatedAt >= 30 * 60_000;
  return liveness === "live" && quiet ? "stalled" : null;
};
