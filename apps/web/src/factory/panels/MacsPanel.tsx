import { msg, T, useMessages, Var } from "gt-react";

import { cn } from "../../lib/utils";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { Section } from "../almanac/Section";
import type { SourceHealth } from "../types";
import { differences, isStale, type MacRecord, type ParityField } from "./macs/parity";
import type { PanelProps } from "./types";

const iso = (at: number) => new Date(at).toISOString();

const PROBLEMS: Record<NonNullable<SourceHealth["errorCategory"]>, string> = {
  "not-installed": msg("GitHub tools are not installed on this Mac"),
  "not-configured": msg("GitHub is not set up on this Mac"),
  "bad-config": msg("GitHub settings have a mistake"),
  "needs-sign-in": msg("GitHub needs a sign-in on this Mac"),
  timeout: msg("GitHub did not answer in time"),
  "too-large": msg("GitHub's answer was too large to read"),
  "bad-output": msg("GitHub's answer could not be understood"),
  failed: msg("GitHub could not be read"),
};

/** Shown for any fact a Mac has not given. Never a guess. */
function NotCollected() {
  return (
    <span className="text-arch-forest/75">
      <T>Not collected yet</T>
    </span>
  );
}

const Mark = ({ children }: { readonly children: React.ReactNode }) => (
  <span className="mt-1 block text-sm font-medium text-arch-gold">{children}</span>
);

function Differs({ labels }: { readonly labels: ReadonlyArray<string> }) {
  if (labels.length === 0) return null;
  return (
    <Mark>
      <T>
        Differs from <Var>{labels.join(", ")}</Var>
      </T>
    </Mark>
  );
}

function Fact({
  term,
  differs,
  children,
}: {
  readonly term: React.ReactNode;
  readonly differs: ReadonlyArray<string>;
  readonly children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)] gap-x-4 border-b border-arch-forest/25 py-2",
        differs.length > 0 && "border-l-2 border-l-arch-gold pl-2",
      )}
    >
      <dt className="arch-label text-sm">{term}</dt>
      <dd className="min-w-0 text-base tabular-nums wrap-break-word">
        {children}
        <Differs labels={differs} />
      </dd>
    </div>
  );
}

function MacEntry({
  mac,
  flags,
  now,
}: {
  readonly mac: MacRecord;
  readonly flags: ReadonlyMap<ParityField, ReadonlyArray<string>>;
  readonly now: number;
}) {
  const m = useMessages();
  const stale = isStale(mac, now);
  const none: ReadonlyArray<string> = [];
  const flag = (field: ParityField) => flags.get(field) ?? none;
  return (
    <article className="min-w-0 py-3">
      <h3 className="font-arch-display text-2xl font-semibold capitalize wrap-break-word">
        {mac.label}
      </h3>
      <p className="mt-1 text-sm tabular-nums">
        {mac.snapshotAt === null ? (
          <NotCollected />
        ) : (
          <>
            <T>
              Snapshot{" "}
              <time dateTime={iso(mac.snapshotAt)}>
                <Var>{formatRelativeTimeLabel(iso(mac.snapshotAt), now, m)}</Var>
              </time>
            </T>
            {stale ? (
              <span className="ml-2 font-medium text-arch-gold">
                <T>Stale</T>
              </span>
            ) : null}
          </>
        )}
      </p>
      {stale && mac.snapshotAt !== null ? (
        <p className="mt-1 text-sm text-pretty">
          <T>
            This Mac has not published for a while. It may be asleep or its factory may be stopped.
            What follows is its last word.
          </T>
        </p>
      ) : null}
      <dl className="mt-2">
        <Fact term={<T>Kit commit</T>} differs={flag("kitCommit")}>
          {mac.kitCommit === null ? <NotCollected /> : <code>{mac.kitCommit}</code>}
        </Fact>
        <Fact term={<T>Install</T>} differs={flag("installDone")}>
          {mac.installDone ? <T>Done</T> : <T>Not done</T>}
        </Fact>
        <Fact term={<T>Crews signed in</T>} differs={flag("crewsSignedIn")}>
          {mac.crewsSignedIn.length === 0 ? (
            <T>None</T>
          ) : (
            <span>{mac.crewsSignedIn.join(", ")}</span>
          )}
        </Fact>
        <Fact term={<T>Orca version</T>} differs={flag("orcaVersion")}>
          {mac.orcaVersion === null ? <NotCollected /> : mac.orcaVersion}
        </Fact>
      </dl>
    </article>
  );
}

export function MacsPanel({ status, now }: PanelProps) {
  const m = useMessages();
  const { otherMacs, otherMacsSource: source } = status;
  const self = status.macs?.find((mac) => mac.label === status.mac.label);
  const flags = differences(self, otherMacs ?? []);
  const note = (children: React.ReactNode) => (
    <p className="mt-2 text-base text-pretty">{children}</p>
  );
  return (
    <Section id="macs" label={<T>Macs</T>}>
      <p className="mt-2 text-sm text-pretty text-arch-forest/75">
        <T>The other Macs, as each last published. Read only.</T>
      </p>
      {source !== undefined && !source.ok ? (
        <p role="status" className="mt-2 text-base font-medium text-arch-gold">
          {m(PROBLEMS[source.errorCategory ?? "failed"])}.{" "}
          {otherMacs !== undefined && otherMacs.length > 0 ? (
            <T>Showing the last snapshots.</T>
          ) : null}
        </p>
      ) : null}
      {otherMacs === undefined && source === undefined ? (
        note(<T>Not collected yet</T>)
      ) : otherMacs === undefined || otherMacs.length === 0 ? (
        source?.ok === false ? null : (
          note(<T>No other Mac has published a snapshot yet.</T>)
        )
      ) : (
        <div className="divide-y divide-arch-forest/25">
          {otherMacs.map((mac) => (
            <MacEntry
              key={mac.label}
              mac={mac}
              flags={flags.get(mac.label) ?? new Map()}
              now={now}
            />
          ))}
        </div>
      )}
    </Section>
  );
}
