// Plain Node code, like `factory-status.ts` beside it. Reads what the other Macs published, at
// most every five minutes, and hands it to the status document. Read only: nothing is sent.
import { type OtherMac, readOtherMacs } from "./other-macs.ts";
import type { ErrorCategory, Run } from "./factory-status.ts";

export const OTHER_MACS_EVERY_MS = 5 * 60_000;

export interface OtherMacsDocument {
  readonly otherMacs: ReadonlyArray<OtherMac & { readonly ageMs: number }>;
  readonly otherMacsSource: {
    readonly ok: boolean;
    readonly at: number;
    readonly errorCategory: ErrorCategory | null;
  };
}

type Row = Readonly<Record<string, unknown>>;
const isRow = (value: unknown): value is Row =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** What the last document held, kept for the ticks between reads and after a failed read. */
const lastDocument = (previous: unknown): Partial<OtherMacsDocument> => {
  if (!isRow(previous) || previous.schemaVersion !== 1) return {};
  const source = previous.otherMacsSource;
  const kept = isRow(source) && Number.isSafeInteger(source.at) ? source : undefined;
  return {
    ...(Array.isArray(previous.otherMacs)
      ? { otherMacs: previous.otherMacs as OtherMacsDocument["otherMacs"] }
      : {}),
    ...(kept === undefined
      ? {}
      : { otherMacsSource: kept as OtherMacsDocument["otherMacsSource"] }),
  };
};

/**
 * The other Macs for the status document. Never throws. Within five minutes of the last read, the
 * last answer stays as it is. A failed read keeps the last Macs and says so in the source, so the
 * page shows them as old rather than as gone.
 */
export const collectOtherMacs = async (options: {
  readonly run: Run;
  readonly self: string;
  readonly now: number;
  readonly previous: unknown;
}): Promise<Partial<OtherMacsDocument>> => {
  const { run, self, now, previous } = options;
  const last = lastDocument(previous);
  const lastAt = last.otherMacsSource?.at ?? 0;
  if (lastAt <= now && now - lastAt < OTHER_MACS_EVERY_MS) return last;
  try {
    const read = await readOtherMacs({ run, self, now });
    if (!read.ok) {
      return {
        ...last,
        otherMacsSource: { ok: false, at: now, errorCategory: read.errorCategory },
      };
    }
    return {
      otherMacs: read.macs.map(({ mac, ageMs }) => ({ ...mac, ageMs })),
      otherMacsSource: { ok: true, at: now, errorCategory: null },
    };
  } catch {
    return { ...last, otherMacsSource: { ok: false, at: now, errorCategory: "failed" } };
  }
};
