import { T, useGT, Var } from "gt-react";

import type { FactoryStatus } from "../types";

export function deriveWorkingNow(status: FactoryStatus): number | null {
  return status.omitted.workers === 0
    ? status.workers.filter((worker) => worker.stage === "building").length
    : null;
}

export type AlmanacCondition =
  | { readonly kind: "crews-live"; readonly count: number }
  | { readonly kind: "capped"; readonly count: number }
  | { readonly kind: "jobs-building"; readonly count: number }
  | { readonly kind: "need-you"; readonly count: number };

export function deriveAlmanacConditions(status: FactoryStatus): ReadonlyArray<AlmanacCondition> {
  const conditions: Array<AlmanacCondition> = [];
  if (status.sources.crews.ok) {
    const live = status.crews.filter((crew) => crew.state === "live").length;
    if (live > 0) conditions.push({ kind: "crews-live", count: live });
    const capped = status.crews.filter((crew) => crew.state === "capped").length;
    if (capped > 0) conditions.push({ kind: "capped", count: capped });
  }
  const building = deriveWorkingNow(status);
  if (building !== null && building > 0) {
    conditions.push({ kind: "jobs-building", count: building });
  }
  if (status.needsYou !== undefined) {
    const needsYou = status.needsYou.length;
    if (needsYou > 0) conditions.push({ kind: "need-you", count: needsYou });
  }
  return conditions;
}

function AlmanacConditionLabel({ condition }: { readonly condition: AlmanacCondition }) {
  switch (condition.kind) {
    case "crews-live":
      return (
        <T>
          <Var>{condition.count}</Var> crews live
        </T>
      );
    case "capped":
      return (
        <T>
          <Var>{condition.count}</Var> capped
        </T>
      );
    case "jobs-building":
      return (
        <T>
          <Var>{condition.count}</Var> jobs building
        </T>
      );
    case "need-you":
      return (
        <T>
          <Var>{condition.count}</Var> need you
        </T>
      );
  }
}

export function AlmanacHero({
  status,
  now,
}: {
  readonly status: FactoryStatus;
  readonly now: number;
}) {
  const gt = useGT();
  const date = new Intl.DateTimeFormat("en", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(new Date(now));
  const workingNow = deriveWorkingNow(status);
  const conditions = deriveAlmanacConditions(status);
  const needsYou = status.needsYou;

  return (
    <header className="border-t-4 border-double border-arch-forest pt-5">
      <div className="grid min-w-0 gap-5 md:grid-cols-[minmax(0,1fr)_19rem] md:items-end">
        <div className="min-w-0">
          <time
            dateTime={new Date(now).toISOString()}
            className="block font-arch-display text-5xl leading-tight font-semibold text-balance sm:text-6xl"
          >
            {date}
          </time>
          {conditions.length > 0 ? (
            <p className="mt-3 max-w-xl text-base text-pretty">
              {conditions.map((condition, index) => (
                <span key={condition.kind}>
                  {index > 0 ? " · " : null}
                  <AlmanacConditionLabel condition={condition} />
                </span>
              ))}
            </p>
          ) : null}
        </div>

        <aside
          aria-label={gt`Needs you`}
          className="border-t border-arch-gold pt-3 md:border-t-0 md:border-l md:pl-5"
        >
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="arch-label text-sm font-medium text-arch-gold">
              <T>Needs you</T>
            </h2>
            <span className="font-arch-display text-3xl font-semibold tabular-nums">
              {needsYou === undefined ? (
                <span className="text-sm">
                  <T>Not collected yet</T>
                </span>
              ) : (
                needsYou.length
              )}
            </span>
          </div>
          {needsYou && needsYou.length > 0 ? (
            <p className="mt-1 line-clamp-2 text-base font-medium leading-5">
              {needsYou[0]?.title}
            </p>
          ) : needsYou ? (
            <p className="mt-1 text-sm text-arch-forest/75">
              <T>Nothing needs you</T>
            </p>
          ) : null}
        </aside>
      </div>

      <p className="mt-5 border-t border-arch-forest/25 pt-2 text-sm">
        <span className="arch-label font-medium text-arch-gold">
          <T>Working now</T>
        </span>{" "}
        {workingNow === null ? (
          <T>Not collected yet</T>
        ) : (
          <span className="font-medium tabular-nums">{workingNow}</span>
        )}
      </p>
    </header>
  );
}
